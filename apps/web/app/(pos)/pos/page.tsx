"use client";

import { usePosText, thaiPosText, type PosTranslator } from "@/lib/pos/usePosText";
import { PosLanguageSetting } from "@/components/pos/PosLanguageProvider";
// จอขายหน้าร้าน
// -------------------------------------------------------------
// กฎที่ยึดตลอดทั้งไฟล์: เครื่องหน้าร้านห้ามคิดเลขเอง
//   • ราคา/สต็อก มาจาก /api/pos/scan เท่านั้น
//   • ยอดที่ส่งไปกับการชำระเงินเป็นยอดที่ "เครื่องเห็น" แต่ฝั่ง server คิดใหม่
//     และปฏิเสธถ้าไม่ตรง (PAYMENT_MISMATCH) — เครื่องไม่ใช่ผู้ตัดสิน
//   • จอเว็บไม่มีโหมดออฟไลน์; native RN รองรับเฉพาะ retail cash แบบคิวเข้ารหัสและซิงก์ภายหลัง
//
// idempotencyKey สร้างที่เครื่อง {device}-{shift}-{seq} — ยิงซ้ำเพราะ response
// หายกลางทางต้องได้บิลเดิม จำเป็นแม้จะไม่ทำโหมดออฟไลน์
import { Fragment, forwardRef, memo, useCallback, useContext, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { InfoCircleOutlined } from "@ant-design/icons";
import { crossSkuGiftPricing } from "@pos-core/crossSkuPromotion";
import RestaurantRequestQueue from '@/components/RestaurantRequestQueue';
import RetailKioskPanel from "@/components/pos/RetailKioskPanel";
import { useLiveRefresh, usePageVisible } from "@/app/hooks/useLiveRefresh";
import { useOrderAlerts } from "@/app/hooks/useOrderAlerts";
import OrderAlertSettingsModal from "@/components/pos/OrderAlertSettingsModal";
import BoardGamePanel from "@/components/pos/BoardGamePanel";
import GiftPromotionSummary from "@/components/pos/GiftPromotionSummary";
import PosDismissibleAlert from "@/components/pos/PosDismissibleAlert";
import CustomerDisplaySettings from "@/components/pos-desktop/CustomerDisplaySettings";
import ManagedDisplaySettings from "@/components/pos-desktop/ManagedDisplaySettings";
import QueueBoardPreferenceSettings from "@/components/pos-desktop/QueueBoardPreferenceSettings";
import KitchenPrinterSettings from "@/components/pos-desktop/KitchenPrinterSettings";
import { hasDesktopKitchenPrinterBridge } from "@/lib/pos/kitchenPrinterClient";
import ReceiptPrinterSettings from "@/components/pos-desktop/ReceiptPrinterSettings";
import ReceiptPrinterStatus from "@/components/pos-desktop/ReceiptPrinterStatus";
import PrinterTestSheet from "@/components/pos/PrinterTestSheet";
import DesktopUpdateMenu from "@/components/pos-desktop/DesktopUpdateMenu";
import { useReceiptPrinter } from "@/components/pos-desktop/useReceiptPrinter";
import { hasDesktopPrinterBridge, printDesktopReceipt } from "@/lib/pos/desktopPrinterClient";
import { alertPollIntervalMs, evaluateAlertRepeat, newAlertIds, IDLE_ALERT_REPEAT, type AlertKind, type AlertRepeatState } from "@/lib/pos/orderAlertSound";
import { incomingOrderAttentionKeys, incomingOrderOperationalState, incomingOrderProblemReason } from "@/lib/pos/incomingOrderAttention";
import { summarizeDeliveryIntakeControls } from "@/lib/pos/deliveryIntakePresentation";
import {
  applyPromotion,
  canonicalPriceTiers,
  isFixedPricePack,
  priceLinesByQty,
  syncSkuPricingSnapshot,
  promotionForVariant,
} from "@/lib/bms/pricing";
import { isCameraScanSupported, needsDecoderDownload, startCameraScan } from "@/lib/pos/cameraScan";
import { cashRoundingForPayments, type CashRounding } from "@/lib/pos/cashRounding";
import { cartLineCharge } from "@/lib/pos/cartCharge";
import { posSearchChoices } from "@/lib/pos/searchChoices";
import { parsePosOpenItems } from "@/lib/bms/posOpenItems";
// เกณฑ์ "เคสนี้เภสัชกรตัดสินได้ไหม" ต้องเป็นชุดเดียวกับ server (ไฟล์นี้ pure ไม่มี import อื่น)
import { isPharmacistReviewableBlock } from "@/lib/bms/pharmacy/productPolicyDecision";
import { RESTAURANT_CANCELLATION_CAUSES } from "@/lib/bms/restaurantCancellationPolicy";
import {
  consumeKeyboardWedgeKey,
  DEFAULT_KEYBOARD_WEDGE_CONFIG,
  IDLE_KEYBOARD_WEDGE_STATE,
  resolveScanContext,
  SCAN_CONTEXT_LABEL_TH,
  type KeyboardWedgeState,
  type ScanContext,
  type ScanSource,
} from "@/lib/pos/scanManager";
import { buildDrawerKick, buildPrinterTestPage, buildReceipt, type PrinterTestPage, type ReceiptLine, type ReceiptPayload } from "@/lib/pos/escpos";
import ReceiptPaper from "@/components/pos/ReceiptPaper";
import { PickupQueueSettings, PickupQueueStrip, readPickupQueueEnabled, writePickupQueueEnabled } from "@/components/pos/PickupQueuePanel";
import { PickupQueueRetryButton } from "@/components/pos/PickupQueueManager";
import PosGuideAssistant from "@/components/work-assistant/PosGuideAssistant";
import {
  posPaymentMethodLabel,
  receiptDocumentTitle,
  receiptLabel,
  receiptLocale,
  type ReceiptLanguageMode,
} from "@/lib/pos/receiptI18n";
import { selectedReturnLines, type ReturnDraft } from "@/lib/pos/returnDraft";
import { missingAttemptPerson, refusedAttempt, repeatAttemptBody, storableAttemptBody, type AttemptPins, type PosAttemptBody } from "@/lib/pos/pendingAttempt";
import { appendSplitPaymentRow, rebalanceSplitPayments, type PosPaymentDraft } from "@/lib/pos/paymentDraft";
import { isEnrollablePhone } from "@/lib/pos/memberEnroll";
import { describePosFailure as describeFailure, describeTransportFailure } from "@/lib/pos/failureMessage";
import { describePosConnectionFailure } from "@pos-core/connectionFailure";
import {
  CUSTOMER_DISPLAY_CHANNEL,
  EMPTY_CUSTOMER_DISPLAY,
  displayBrand, displayMemberName,
  type CustomerDisplayPayload,
} from "@/lib/pos/customerDisplay";
import {
  findRememberedPrinter,
  isWebUsbSupported,
  requestPrinter,
  sendToPrinter,
} from "@/lib/pos/printerClient";
import {
  clearPosDeviceToken,
  hasDesktopCustomerDisplayBridge,
  hasDesktopManagedDisplayBridge,
  hasDesktopPosBridge,
  posDeviceStorageNamespace,
  readPosDeviceToken,
  requestDesktopOperationalAttention,
  writeBrowserPosDeviceToken,
} from "@/lib/pos/deviceTokenClient";
import { browserPairingCodeFrom, redeemBrowserPairingCode } from "@/lib/pos/browserPairingCode";
import { PosWorkspaceContext, type PosIncomingFeedHealth, type PosTab } from "@/components/pos/PosWorkspaceContext";
import { PosConnectionStatus } from "@/components/realtime/RealtimeProvider";
import { posDiagnosticFetch as fetch } from "@/lib/pos/diagnosticFetch";
import { bangkokDateKey } from "@/lib/date";

/**
 * แถบงานด้านซ้าย — จอ POS สูง 768px เป็นมาตรฐาน แกนตั้งจึงเป็นของหายาก
 * ของที่ใช้วันละไม่กี่ครั้ง (กะ/ตั้งค่า/คืนของ) ย้ายมาอยู่แกนนอนที่เหลือเฟือ
 * เหลือแกนตั้งไว้ให้ตะกร้ากับปุ่มจ่ายซึ่งใช้วันละร้อยครั้ง
 *
 * สลับเฉพาะคอลัมน์ซ้าย — คอลัมน์ยอดเงิน/ปุ่มชำระอยู่ขวาตลอด เพราะคิวหน้าร้าน
 * ซ้อนกันได้: คนแรกยังจ่ายไม่จบ คนถัดไปยื่นบิลมาขอคืนของ
 */
/** จอค้าปลีกเห็นเฉพาะออร์เดอร์ออนไลน์/แชทที่รอคนกดรับ — ไม่มีตั๋วครัวและไม่มีคิว QR ที่นี่ */
const POS_ALERT_KINDS: readonly AlertKind[] = ["CHAT_REQUEST", "PICKUP_READY"] as const;
const POS_TABS = (posText: PosTranslator = thaiPosText) => ([
  { key: "sell", label: posText("ขาย") },
  { key: "boardgame", label: posText("โต๊ะ") },
  { key: "incoming", label: posText("ออร์เดอร์เข้า") },
  { key: "returns", label: posText("คืน") },
  { key: "stock", label: posText("รับของ") },
  { key: "deposits", label: posText("มัดจำ") },
  { key: "shift", label: posText("กะ") },
  { key: "settings", label: posText("ตั้งค่า") },
] as const);

/**
 * ไอคอนต้องเป็น SVG ห้ามใช้ตัวอักษร
 * เคยใช้ "↩" (U+21A9) กับ "⚙" (U+2699) ซึ่งมี emoji variant อยู่ในมาตรฐาน Unicode
 * → iOS เลือกเรนเดอร์เป็นภาพสีให้เอง แถบล่างบน iPhone จึงมีไอคอนสีโผล่มาสองตัว
 * ส่วน "▮▍▮"/"▤" เป็นอักขระเรขาคณิตที่รูปร่าง/ความกว้างเปลี่ยนไปตามฟอนต์ที่แต่ละ
 * เครื่องมี และบางเครื่องไม่มี glyph เลยต้องยืมฟอนต์อื่นมาแทน
 * SVG คุมขนาด เส้น และสีได้เอง และได้หน้าตาเดียวกันทุกเครื่อง
 */
function PosTabIcon({ tab }: { tab: PosTab }) {

  if (tab === "sell") {
    // รถเข็น = งานขาย; ไอคอนบาร์โค้ดยังอยู่ที่ช่องยิงซึ่งบอก input mode โดยตรงกว่า
    return (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9"
           strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M3 4h2l2.1 10.2a2 2 0 002 1.6h7.7a2 2 0 001.9-1.4L21 7H6" />
        <circle cx="10" cy="20" r="1.25" fill="currentColor" stroke="none" />
        <circle cx="18" cy="20" r="1.25" fill="currentColor" stroke="none" />
      </svg>
    );
  }
  if (tab === "boardgame") {
    // ลูกเต๋า + นาฬิกา = โต๊ะที่คิดเงินตามเวลา ไม่ใช่สินค้า
    return (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9"
           strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3" y="12.5" width="8.5" height="8.5" rx="1.6" />
        <circle cx="7.25" cy="16.75" r="1" fill="currentColor" stroke="none" />
        <circle cx="16" cy="8" r="5" />
        <path d="M16 5.2V8l1.9 1.2" />
      </svg>
    );
  }
  if (tab === "returns") {
    // ลูกศรย้อนกลับ = คืนของ
    return (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
           strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M9 14L4 9l5-5" />
        <path d="M4 9h11a5 5 0 010 10h-3" />
      </svg>
    );
  }
  if (tab === "incoming") {
    return (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9"
           strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M5 8h14v11H5zM8 8a4 4 0 018 0" />
        <path d="M9 13h6M12 10v6" />
      </svg>
    );
  }
  if (tab === "stock") {
    return (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9"
           strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M4 8l8-4 8 4-8 4z" />
        <path d="M4 8v8l8 4 8-4V8M12 12v8" />
        <path d="M8 6l8 4" />
      </svg>
    );
  }
  if (tab === "deposits") {
    // ใบรับเงิน = มัดจำ/ยอดค้าง
    return (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9"
           strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M6 3.5h12v17l-3-2-3 2-3-2-3 2z" />
        <path d="M9 8h6M9 12h6" />
      </svg>
    );
  }
  if (tab === "shift") {
    // สมุดบันทึก = กะ/ลิ้นชักเงินสด
    return (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9"
           strokeLinecap="round" aria-hidden="true">
        <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
        <path d="M3.5 9h17M3.5 13h17M3.5 16.5h17" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9"
         strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="3.1" />
      <path d="M19.4 15a1.6 1.6 0 00.33 1.77l.06.06a2 2 0 01-2.83 2.83l-.06-.06a1.6 1.6 0 00-1.77-.33 1.6 1.6 0 00-1 1.47V21a2 2 0 01-4 0v-.1A1.6 1.6 0 008.1 19.4a1.6 1.6 0 00-1.77.33l-.06.06a2 2 0 01-2.83-2.83l.06-.06A1.6 1.6 0 003.83 15a1.6 1.6 0 00-1.47-1H2a2 2 0 010-4h.1a1.6 1.6 0 001.47-1 1.6 1.6 0 00-.33-1.77l-.06-.06a2 2 0 012.83-2.83l.06.06A1.6 1.6 0 009 3.83 1.6 1.6 0 0010 2.36V2a2 2 0 014 0v.1a1.6 1.6 0 001 1.47 1.6 1.6 0 001.77-.33l.06-.06a2 2 0 012.83 2.83l-.06.06A1.6 1.6 0 0020.17 9v.05a1.6 1.6 0 001.47 1H22a2 2 0 010 4h-.1a1.6 1.6 0 00-1.5 1z" />
    </svg>
  );
}

/** ไอคอนบาร์โค้ดหน้าช่องยิง — เหตุผลเดียวกับ PosTabIcon: ห้ามใช้อักขระ ▮▍▮▏▮ */
function ScanBarcodeIcon() {

  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"
         style={{ width: 22, height: 22, flex: "none", color: "var(--pos-accent)" }}>
      <rect x="2.5" y="5" width="2.2" height="14" rx=".6" />
      <rect x="6" y="5" width="1.1" height="14" rx=".4" />
      <rect x="8.6" y="5" width="2.8" height="14" rx=".6" />
      <rect x="12.7" y="5" width="1.1" height="14" rx=".4" />
      <rect x="15.2" y="5" width="2.2" height="14" rx=".6" />
      <rect x="18.8" y="5" width="2.7" height="14" rx=".6" />
    </svg>
  );
}

/** Payment icons stay inline SVG so the register has the same shape on every OS/font. */
function PaymentMethodIcon({ method }: { method: (ReturnType<typeof METHODS>)[number]["key"] }) {

  if (method === "CASH") {
    return (
      <svg className="pos-sale-method-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
        <rect x="3" y="6" width="18" height="12" rx="2" />
        <circle cx="12" cy="12" r="2.6" />
        <path d="M6 9h.01M18 15h.01" />
      </svg>
    );
  }
  if (method === "QR") {
    return (
      <svg className="pos-sale-method-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M3 3h8v8H3V3zm2 2v4h4V5H5zm8-2h8v8h-8V3zm2 2v4h4V5h-4zM3 13h8v8H3v-8zm2 2v4h4v-4H5zm9-2h3v3h-3v-3zm4 0h3v5h-2v3h-3v-5h2v-3zm-5 5h3v3h-3v-3z" />
      </svg>
    );
  }
  if (method === "CARD") {
    return (
      <svg className="pos-sale-method-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <path d="M3 9h18M7 15h4" />
      </svg>
    );
  }
  return (
    <svg className="pos-sale-method-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M5 7h14a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V6a2 2 0 012-2h11" />
      <path d="M16 12h5v4h-5a2 2 0 010-4z" />
    </svg>
  );
}

/** ขอบซ้าย/ขวาที่กล่องลอยถูกตัดจริง = กล่องบรรพบุรุษตัวแรกที่ overflow-x ไม่ visible หรือหน้าจอ */
function clippingBoundsOf(element: HTMLElement): { left: number; right: number } {
  for (let node = element.parentElement; node; node = node.parentElement) {
    if (getComputedStyle(node).overflowX !== "visible") {
      const rect = node.getBoundingClientRect();
      return { left: rect.left, right: rect.right };
    }
  }
  return { left: 0, right: window.innerWidth };
}

/**
 * คำอธิบายเฉพาะจุดสำหรับกฎที่มีผลต่อเงิน สต็อก หรือสถานะบิล
 *
 * ใช้ <details> เพื่อให้เปิดด้วย click/touch/keyboard ได้โดยไม่ผูกกับ hover ซึ่งใช้
 * ไม่ได้บนแท็บเล็ตหน้าเคาน์เตอร์ โดยติด listener เฉพาะช่วงที่กล่องนั้นเปิดอยู่
 */
function PosHelp({ title, children, align = "left" }: {
  title: string;
  children: ReactNode;
  align?: "left" | "right";
}) {
  const posText = usePosText();
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  // ด้านที่กล่องคำอธิบายกางออก · `align` เป็นแค่ค่าตั้งต้น — ปุ่ม (i) ที่อยู่ชิดขอบขวาของ
  // แผงงานจะกางกล่องกว้าง 310px ออกไปพ้นขอบแล้วถูก overflow ของแผงตัดทิ้ง (เจอที่ช่อง
  // "วันรับของ" ในแท็บมัดจำบนจอ 1024px) จึงวัดตอนเปิดแล้วสลับไปอีกฝั่งเมื่อฝั่งนั้นพอดีกว่า
  const [placement, setPlacement] = useState(align);

  useLayoutEffect(() => {
    if (!open) {
      setPlacement(align);
      return;
    }
    const details = detailsRef.current;
    const popover = details?.querySelector<HTMLElement>(".pos-help-popover");
    if (!details || !popover) return;
    const bounds = clippingBoundsOf(details);
    const summary = details.getBoundingClientRect();
    const width = popover.getBoundingClientRect().width;
    const fitsLeft = summary.left + width <= bounds.right;
    const fitsRight = summary.right - width >= bounds.left;
    if (align === "left" && !fitsLeft && fitsRight) setPlacement("right");
    else if (align === "right" && !fitsRight && fitsLeft) setPlacement("left");
    else setPlacement(align);
  }, [open, align]);

  useEffect(() => {
    if (!open) return;

    const close = (restoreFocus = false) => {
      const details = detailsRef.current;
      if (!details) return;
      details.open = false;
      setOpen(false);
      if (restoreFocus) details.querySelector<HTMLElement>("summary")?.focus();
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && !detailsRef.current?.contains(target)) close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close(true);
    };

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <details
      ref={detailsRef}
      className={`pos-help pos-help--${placement}`}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary aria-label={posText("ดูคำอธิบาย: {v0}", { v0: title })} title={title}>
        <InfoCircleOutlined aria-hidden="true" />
      </summary>
      <div className="pos-help-popover" role="note">
        <strong>{title}</strong>
        <span>{children}</span>
      </div>
    </details>
  );
}

const LAST_RECEIPT_KEY = "bms.pos.lastReceipt";
const PENDING_SALE_KEY = "bms.pos.pendingSale";
const PENDING_DEPOSIT_SALE_KEY = "bms.pos.pendingDepositSale";
// จำแท็บ + ตะกร้าที่กำลังขายไว้ข้ามการรีเฟรช/แท็บถูกดีดจาก memory (พบบ่อยบนแท็บเล็ต
// หน้าร้าน) — ต่อท้ายด้วย token เพื่อผูกกับเครื่อง POS เครื่องนี้เท่านั้น เครื่องอื่น
// ที่ share browser เดียวกันจะไม่เห็นของกันและกัน
// ตั้งใจ "เก็บบางอย่าง" ไม่ใช่ "เก็บทั้งหมด": PIN ทุกตัว, ร่างรับของ PO, และการอนุมัติ
// เภสัชกร ไม่ถูกเก็บ/คืนค่าอัตโนมัติเด็ดขาด — สิ่งเหล่านั้นผูกกับเวลา/สถานะที่เปลี่ยน
// ได้ระหว่างที่ค้างไว้ (กะปิด, PO ถูกรับที่เครื่องอื่น, ตะกร้าที่เภสัชกรอนุมัติถูกแก้)
// คืนค่าแบบเงียบ ๆ เสี่ยงกว่าไม่คืนเลย ส่วนตะกร้าขายปลอดภัยเพราะ createOrder คิดราคา
// จาก catalog ปัจจุบันเสมอตอนกดจ่ายจริง (สูตรเดียวกับพักบิล 7.97)
const LOCAL_TAB_KEY_PREFIX = "bms.pos.localTab.";
const LOCAL_CART_DRAFT_KEY_PREFIX = "bms.pos.localCartDraft.";
// ดราฟต์ที่ค้างนานกว่านี้ไม่คืนให้ — กันกะก่อนหน้าทิ้งตะกร้าไว้ข้ามคืนแล้วกะถัดไปเจอ
const LOCAL_CART_DRAFT_MAX_AGE_MS = 8 * 60 * 60 * 1000;

type ScanHit = {
  sku: string;
  productName: string;
  receiptName: string;
  size: string;
  packCode: string;
  unitName: string;
  baseQty: number;
  packPrice: number;
  basePrice: number;
  /** ขั้นราคาส่ง (8.1) — จอคิดด้วย unitPriceForQty ตัวเดียวกับ createOrder */
  priceTiers?: Array<{
    minQty: number;
    scope?: "PER_VARIANT_FIXED" | "CROSS_VARIANT_PERCENT";
    size?: string | null;
    unitPrice?: number | null;
    discountPct?: number | null;
  }>;
  /** true = สินค้านี้ต้องระบุเลขเครื่องครบทุกชิ้นก่อนขาย (8.3) */
  serialTracked?: boolean;
  /** โปรที่ใช้งานอยู่ (8.7) — จอคิดด้วย applyPromotion ตัวเดียวกับ createOrder */
  promotion?: import("@/lib/bms/pricing").Promotion | null;
  /**
   * ตัวเลือกที่ server อนุญาตสำหรับ SKU+size นี้
   *
   * ⚠️ `priceDelta` **เข้ายอดบิล** — `createOrderInTx()` บวก `priceDelta × จำนวนหน่วยขาย`
   * ท้ายสุดหลังราคาส่ง/โปร · คอมเมนต์เดิมตรงนี้เขียนว่า "มีผลต่อ stock ไม่ใช่ราคา" ซึ่งเลิก
   * จริงตั้งแต่ 9.45 และทำให้จอไม่เคยบวกส่วนเพิ่มเลย → บิลที่มีตัวเลือกแบบมีราคาโดน
   * PAYMENT_MISMATCH แล้วถูกทิ้งทั้งใบ
   */
  modifiers?: Array<{ code: string; name: string; priceDelta?: number }>;
  available: number;
  /** false = สูตร/ไม่นับสต็อก/ชุดสินค้า: available เป็น 0 โดยตั้งใจ ไม่ได้แปลว่าหมด */
  stockTracked?: boolean;
  /** รูปหลัก — มีค่าเฉพาะการยิงโหมด "เช็คของ" (?withImage=1) เท่านั้น */
  imageUrl?: string | null;
  /** Raw prefix-22 scale label; server re-parses it when committing the sale. */
  scaleBarcode?: string | null;
};

type CartLine = ScanHit & {
  packQty: number;
  key: string;
  modifierCodes?: string[];
  /** เลขเครื่องที่พนักงานยิง/พิมพ์ไว้สำหรับบรรทัดนี้ (8.3) */
  serials?: string[];
  orderItemId?: string;
  returnedPackQty?: number;
  refundablePackQty?: number;
};

function cartPricingSignature(line: ScanHit): string {
  return JSON.stringify({
    sku: line.sku,
    size: line.size,
    packCode: line.packCode,
    scaleBarcode: line.scaleBarcode ?? null,
    baseQty: line.baseQty,
    packPrice: line.packPrice,
    basePrice: line.basePrice,
    priceTiers: canonicalPriceTiers(line.priceTiers ?? []),
    promotion: line.promotion ?? null,
    // ส่วนเพิ่มของตัวเลือกเข้ายอดบิล การแก้ราคาตัวเลือกกลางบิลจึงต้องนับเป็น "ราคาเปลี่ยน"
    // เหมือนราคาป้าย ไม่งั้นแคชเชียร์รับเงินด้วยยอดเก่าแล้ว server ปฏิเสธ
    modifiers: [...(line.modifiers ?? [])]
      .map((modifier) => [modifier.code, Number(modifier.priceDelta ?? 0)] as const)
      .sort((a, b) => a[0].localeCompare(b[0])),
    serialTracked: line.serialTracked === true,
  });
}
const variantPricingKey = (sku: string, size: string) => `${sku}\u0000${size}`;

/**
 * สิ่งที่บรรทัดนี้คิดเงินจริง — ราคาต่อหน่วย × จำนวนหน่วย
 *
 * ของชั่งขาย (9.41) คิดเป็นหน่วยฐาน (กรัม) ไม่ใช่ "1 ป้าย": `packQty` คือจำนวนป้าย
 * ส่วนน้ำหนักอยู่ใน `baseQty` · ยอดรวมบิล บรรทัดคำอธิบาย และยอดท้ายบรรทัด ต้องอ่านกฎ
 * เดียวกันจากที่นี่ ไม่งั้นจอบอกคนละเลขกันเอง (เคยเป็น: ของชั่งที่ติดราคาส่งโชว์ยอด
 * ต่อกรัมท้ายบรรทัด แต่ยอดรวมคิดเต็มน้ำหนัก)
 */
/**
 * ตัวเลือกผู้อนุมัติของงานหนึ่ง — กรองด้วย "สิทธิ์ที่ต้องใช้จริง" ไม่ใช่แค่ "มี PIN"
 *
 * เดิมทุก dropdown กรองแค่ `hasPin` (บางที่ก็ไม่ตัดตัวเองออกด้วยซ้ำ) แคชเชียร์จึงเลือกคนที่
 * อนุมัติไม่ได้ แล้วเพิ่งรู้ตอนคนนั้นเดินมากด PIN ต่อหน้าลูกค้าแล้ว
 *
 * `excludeUserId` สำหรับงานที่กฎบังคับว่าผู้อนุมัติต้องเป็นคนละคนกับคนขาย (ยกเลิกบิล ·
 * ส่วนลดมือ · เงินออกลิ้นชัก) — ส่วนขายเชื่อกับการอนุมัติของเภสัชกรอนุญาตให้เป็นคนเดียวกันได้
 * โดยตั้งใจ (ร้านเล็กมีหัวหน้าคนเดียวที่ยืนขายเอง) จึงไม่ตัดออก
 *
 * ⚠️ นี่คือ UX ไม่ใช่ด่าน — server ตรวจสิทธิ์ของผู้อนุมัติซ้ำทุกครั้งอยู่แล้ว
 */
function approverOptions(
  session: Session | null,
  permission: string,
  excludeUserId?: string | null
) {
  return (session?.approvers ?? []).filter((person) =>
    person.approvals.includes(permission)
    && (!excludeUserId || person.id !== excludeUserId)
  );
}

/**
 * ตัวเลือกในกล่องผู้อนุมัติ พร้อมบรรทัดแรกที่อธิบายตัวเองเมื่อไม่มีใครอนุมัติได้
 *
 * dropdown ที่ว่างเปล่าโดยไม่บอกอะไรอ่านได้ว่า "ระบบพัง" — ทั้งที่คำตอบจริงคือร้านนี้ยังไม่มี
 * ใครที่ทั้งตั้ง PIN แล้วและมีสิทธิ์นี้ ซึ่งแก้ได้ที่หลังบ้าน
 */
function ApproverOptions({ session, permission, excludeUserId, placeholder }: {
  session: Session | null;
  permission: string;
  excludeUserId?: string | null;
  placeholder: string;
}) {
  const posText = usePosText();
  const list = approverOptions(session, permission, excludeUserId);
  // คนที่มีสิทธิ์แต่ยังไม่ตั้ง PIN ยังขึ้นในรายการแบบเลือกไม่ได้ พร้อมบอกเหตุผล — หายไปเฉย ๆ
  // แล้วให้แคชเชียร์เดาว่าทำไมคนที่ควรอนุมัติได้ไม่อยู่ในลิสต์ คือกฎเดียวกับ dropdown คนขาย
  return <>
    <option value="">{list.length ? placeholder : posText("— ไม่มีใครในร้านนี้อนุมัติงานนี้ได้ —")}</option>
    {list.map((person) => (
      <option key={person.id} value={person.id} disabled={!person.hasPin}>
        {person.name ?? person.email ?? person.id}{person.role ? ` · ${person.role}` : ""}
        {person.hasPin ? "" : posText(" — ยังไม่ตั้ง PIN")}
      </option>
    ))}
  </>;
}

// cartLineCharge / modifierUnitPriceOf ย้ายไป @/lib/pos/cartCharge แล้ว — เป็นเลขที่คนจ่ายจริง
// จึงต้องเทสได้โดยไม่ต้องเรนเดอร์จอทั้งหน้า

function cartLineKey(hit: ScanHit, modifierCodes: readonly string[] = []): string {
  const modifiers = [...modifierCodes].map((code) => code.trim().toUpperCase()).filter(Boolean).sort();
  return `${hit.sku}__${hit.size}__${hit.packCode}__${hit.scaleBarcode ?? ""}__${modifiers.join(",")}`;
}

function addScanHitToCart(cart: CartLine[], hit: ScanHit, key: string): CartLine[] {
  // price tiers / promotion are SKU-wide. A scan of another size is the newest
  // snapshot for every size already in the cart, not only for the scanned line.
  const synced = syncSkuPricingSnapshot(cart, hit);
  const found = synced.find((line) => line.key === key);
  if (found) {
    return synced.map((line) => line.key === key
      ? { ...line, ...hit, packQty: line.packQty + 1, key: line.key, serials: line.serials }
      : line);
  }
  return [...synced, { ...hit, packQty: 1, key }];
}
/** สมาชิกที่ค้นเจอจาก /api/pos/member (7.96) */
type PosMember = {
  customerId: string;
  name: string;
  phone: string | null;
  memberNo: string | null;
  pointsBalance: number;
  pointsUsable: number;
  tier: { code: string; name: string; discountType: string; discountValue: number } | null;
};

/**
 * บัญชีเครดิตของลูกค้าที่ผูกกับบิลนี้ (9.30)
 *
 * ตัวเลขทุกตัวมาจาก server · จอห้ามคำนวณ availableCredit เอง เพราะกฎวงเงินถูก
 * ตัดสินซ้ำในทรานแซกชันที่ตัดสต็อกอยู่แล้ว สองสูตรจะ drift แล้วจอบอกว่าขายได้
 * ทั้งที่ server จะปฏิเสธ
 */
type ArAccountView = {
  id: string;
  status: "ACTIVE" | "ON_HOLD" | "CLOSED";
  creditLimit: number;
  balance: number;
  creditLineAvailable: number;
  creditBalance: number;
  availableCredit: number;
  overdueAmount: number;
  openInvoiceCount: number;
  termsDays: number;
};

/** ผลคิดส่วนลดจาก server — จอห้ามคิดเลขนี้เอง (ต้องตรงกับตอน commit) */
type ParkedSale = {
  id: string;
  label: string;
  itemCount: number;
  subtotalHint: number;
  cart: unknown;
  parkedByName: string | null;
  createdAt: string;
  pharmacyReview: {
    assessmentId: string;
    caseCode: string;
    status: string | null;
    canResume: boolean;
    requiresSafetyCheck: boolean;
  } | null;
};

type PharmacyReviewLink = {
  assessmentId: string;
  caseCode: string;
  status: string | null;
  requiresSafetyCheck: boolean;
};

type ParkedCartSnapshot = {
  version: 2;
  lines: CartLine[];
  member?: PosMember | null;
  pointsToRedeem?: string;
  couponCode?: string;
  extraLines?: Array<{ label: string; unitAmount: string }>;
  openItems?: Array<{ label: string; qty: string; unitAmount: string; vatCategory: "V" | "N" | "" }>;
  pharmacyReview?: {
    assessmentId: string;
    caseCode: string;
    requiresSafetyCheck: boolean;
  } | null;
};

function parseParkedCartSnapshot(raw: unknown): ParkedCartSnapshot {
  if (Array.isArray(raw)) {
    return { version: 2, lines: raw as CartLine[] };
  }
  if (!raw || typeof raw !== "object") {
    return { version: 2, lines: [] };
  }
  const value = raw as Record<string, unknown>;
  return {
    version: 2,
    lines: Array.isArray(value.lines) ? value.lines as CartLine[] : [],
    member: value.member && typeof value.member === "object" ? value.member as PosMember : null,
    pointsToRedeem: typeof value.pointsToRedeem === "string" ? value.pointsToRedeem : "",
    couponCode: typeof value.couponCode === "string" ? value.couponCode : "",
    extraLines: Array.isArray(value.extraLines)
      ? (value.extraLines as Array<any>).map((line) => ({
          label: typeof line?.label === "string" ? line.label : "",
          unitAmount: typeof line?.unitAmount === "string" ? line.unitAmount : "",
        }))
      : [],
    openItems: Array.isArray(value.openItems)
      ? (value.openItems as Array<any>).slice(0, 10).map((line) => ({
          label: typeof line?.label === "string" ? line.label : "",
          qty: typeof line?.qty === "string" ? line.qty : "",
          unitAmount: typeof line?.unitAmount === "string" ? line.unitAmount : "",
          vatCategory: line?.vatCategory === "V" || line?.vatCategory === "N" ? line.vatCategory : "",
        }))
      : [],
    pharmacyReview:
      value.pharmacyReview && typeof value.pharmacyReview === "object"
        ? {
            assessmentId: String((value.pharmacyReview as any).assessmentId || "").trim(),
            caseCode: String((value.pharmacyReview as any).caseCode || "").trim(),
            requiresSafetyCheck: (value.pharmacyReview as any).requiresSafetyCheck === true,
          }
        : null,
  };
}

function pharmacyReviewStatusLabel(status: string | null | undefined, posText: PosTranslator = thaiPosText): string {
  switch (status) {
    case "APPROVED":
      return posText("อนุมัติแล้ว");
    case "WAITING_FOR_PHARMACIST":
      return posText("รอเภสัชกรรับเคส");
    case "PHARMACIST_REVIEWING":
    case "IN_REVIEW":
      return posText("กำลังตรวจ");
    case "NEED_MORE_INFORMATION":
      return posText("รอข้อมูลเพิ่ม");
    case "REJECTED":
      return posText("ไม่อนุมัติ");
    case "REFER_TO_DOCTOR":
      return posText("ส่งต่อพบแพทย์");
    case "EMERGENCY_REFERRAL":
      return posText("ส่งฉุกเฉิน");
    case "EXPIRED":
      return posText("หมดอายุ");
    case "PENDING":
    default:
      return posText("รอเภสัช");
  }
}

function pharmacyReviewBlockedResumeMessage(caseCode: string, status: string | null | undefined, posText: PosTranslator = thaiPosText): string {
  const label = caseCode.trim() ? posText("เคส {v0}", { v0: caseCode.trim() }) : posText("บิลนี้");
  switch (status) {
    case "REJECTED":
      return posText("{v0} ไม่อนุมัติ — ตรวจคำแนะนำเภสัชกรหรือส่งเคสใหม่ก่อนขายต่อ", { v0: label });
    case "EXPIRED":
      return posText("{v0} หมดอายุ — ต้องส่งเคสใหม่ก่อนขายต่อ", { v0: label });
    case "REFER_TO_DOCTOR":
      return posText("{v0} ถูกส่งต่อพบแพทย์ — ขายต่อจากบิลนี้ไม่ได้", { v0: label });
    case "EMERGENCY_REFERRAL":
      return posText("{v0} ถูกส่งต่อฉุกเฉิน — ขายต่อจากบิลนี้ไม่ได้", { v0: label });
    case "NEED_MORE_INFORMATION":
      return posText("{v0} ยังรอข้อมูลเพิ่มจากเภสัชกร — เรียกกลับมาขายต่อไม่ได้", { v0: label });
    case "PHARMACIST_REVIEWING":
      return posText("{v0} กำลังอยู่ระหว่างเภสัชกรตรวจ — เรียกกลับมาขายต่อไม่ได้", { v0: label });
    case "WAITING_FOR_PHARMACIST":
    case "IN_REVIEW":
    case "PENDING":
    default:
      return posText("{v0} ยังรอเภสัชกรอนุมัติ — เรียกกลับมาขายต่อไม่ได้", { v0: label });
  }
}

type CashMovement = {
  id: string;
  direction: "IN" | "OUT";
  amount: number;
  reason: string;
  actorName: string | null;
  approvedByName: string | null;
  createdAt: string;
};

type PosExpenseKind = "DIRECT" | "ADVANCE";
type PosExpenseEntryMode = PosExpenseKind | "PERSONAL" | "PETTY_CASH";
type PosExpenseCategory = "INGREDIENTS" | "PACKAGING" | "DELIVERY" | "TRANSPORT"
  | "CLEANING" | "REPAIRS" | "UTILITIES" | "OTHER";
type PosExpense = {
  id: string;
  kind: PosExpenseKind;
  fundingSource: "DRAWER" | "PERSONAL" | "PETTY_CASH";
  category: PosExpenseCategory;
  description: string;
  payee: string | null;
  status: "OPEN" | "SETTLED";
  advancedAmount: number;
  actualAmount: number | null;
  returnedAmount: number;
  extraCashOut: number;
  receiptRef: string | null;
  actorName: string | null;
  approvedByName: string | null;
  settledByName: string | null;
  settlementApprovedByName: string | null;
  pettyCashBalanceAfter: number | null;
  createdAt: string;
  settledAt: string | null;
};

type PosPettyCashLedgerEntry = {
  id: string;
  direction: "IN" | "OUT";
  source: "OWNER_PERSONAL" | "BUSINESS_ACCOUNT" | "EXPENSE";
  amount: number;
  balanceAfter: number;
  reason: string;
  evidenceRef: string;
  actorName: string | null;
  createdAt: string;
};

const POS_EXPENSE_CATEGORY_LABELS = (posText: PosTranslator = thaiPosText): Record<PosExpenseCategory, string> => ({
  INGREDIENTS: posText("วัตถุดิบ/ของใช้ในการขาย"),
  PACKAGING: posText("ถุง/บรรจุภัณฑ์"),
  DELIVERY: posText("ค่าส่ง/ค่าขนส่งสินค้า"),
  TRANSPORT: posText("ค่าเดินทาง"),
  CLEANING: posText("ทำความสะอาด"),
  REPAIRS: posText("ซ่อมแซม"),
  UTILITIES: posText("ค่าน้ำ/ไฟ/สาธารณูปโภค"),
  OTHER: posText("อื่น ๆ"),
});

type PosDeposit = {
  id: string;
  orderId: string;
  locationId: string;
  customerNote: string | null;
  totalAmount: number;
  depositPaid: number;
  balanceDue: number;
  dueAt: string | null;
  overdue: boolean;
  createdAt?: string;
  customerName?: string | null;
  customerPhone?: string | null;
  memberNo?: string | null;
  locationName?: string | null;
  isOtherLocation?: boolean;
  itemQty?: number;
  items?: Array<{ name: string; size: string | null; qty: number }>;
};

type PosDepositCandidateOrder = {
  orderId: string;
  channel: string;
  totalAmount: number;
  itemCount: number;
  createdAt: string;
};

type ShiftReport = {
  shiftId: string;
  deviceCode: string;
  locationName: string | null;
  status: "OPEN" | "CLOSED";
  openedAt: string;
  openedByName: string | null;
  closedAt: string | null;
  openingFloat: number;
  salesTotal: number;
  billCount: number;
  voidCount: number;
  voidTotal: number;
  returnCount: number;
  returnTotal: number;
  discountTotal: number;
  roundingTotal: number;
  byMethod: Array<{ method: string; count: number; amount: number }>;
  byCashier: Array<{ cashier: string; billCount: number; amount: number }>;
  cashIn: number;
  cashOut: number;
  cashRefunds: number;
  expenseCount: number;
  expenseTotal: number;
  personalExpenseCount: number;
  personalExpenseTotal: number;
  pettyCashExpenseCount: number;
  pettyCashExpenseTotal: number;
  openExpenseCount: number;
  openExpenseAmount: number;
  noSaleCount: number;
  expectedCash: number | null;
  expectedCashHidden: boolean;
  countedCash: number | null;
  cashVariance: number | null;
};

type ShiftHistoryItem = {
  id: string;
  status: "OPEN" | "CLOSED";
  openedAt: string;
  closedAt: string | null;
  openedByName: string | null;
  closedByName: string | null;
  expectedCash: number | null;
  countedCash: number | null;
  cashVariance: number | null;
};

type MemberPreview = {
  status: string | null;
  reason: string | null;
  subtotal: number;
  amountDue: number | null;
  grossAmountDue?: number | null;
  reservationDepositApplied?: number;
  tierDiscount: number;
  tierLabel: string | null;
  couponDiscount: number;
  pointsDiscount: number;
  pointsUsed: number;
  manualDiscount: number;
  totalDiscount: number;
  netTotal: number;
  capped: boolean;
  /** อัตราแลกของร้าน — จอใช้บอกมูลค่าล่วงหน้าและปรับจำนวนเป็นก้าวละหน่วยแลก */
  redeemPointsPerUnit: number;
  redeemBahtPerUnit: number;
  redeemMinPoints: number;
  /** เหตุผลที่ใช้โค้ดนี้ไม่ได้ — null = ใช้ได้ (หรือไม่ได้กรอกโค้ด) */
  couponError: string | null;
  /** โปรแกรมสะสมแต้มของร้านเปิดอยู่ไหม */
  loyaltyEnabled: boolean;
  /** แต้มที่บิลนี้จะได้ (server คิดด้วยบันไดเดียวกับตอน commit) · null = ยังไม่ผูกสมาชิก */
  pointsWillEarn: number | null;
  /** เหตุที่จะได้ 0 แต้ม · null = ได้แต้มจริง หรือยังไม่ผูกสมาชิก */
  pointsEarnBlock: "PROGRAM_DISABLED" | "BELOW_MIN_SPEND" | "NO_VISIT_POINTS" | "RATE_TOO_LOW" | null;
};

/**
 * ทำไมบิลนี้จะไม่ได้แต้ม — แปลรหัสจาก server เป็นประโยคที่พนักงานหน้าเคาน์เตอร์
 * ทำอะไรต่อได้ · ห้ามให้จอเดาเหตุผลเอง (server เป็นคนตัดสินด้วยบันไดชุดเดียว)
 *
 * ไม่ชี้ไป /admin เพราะบัญชี pos_only เปิดไม่ได้ — ทางที่ถูกของคนหน้าเคาน์เตอร์
 * คือแจ้งผู้จัดการ
 */
function earnBlockText(block: MemberPreview["pointsEarnBlock"], posText: PosTranslator = thaiPosText): string {
  switch (block) {
    case "PROGRAM_DISABLED":
      return posText("โปรแกรมสะสมแต้มของร้านปิดอยู่ · บิลนี้จะไม่ได้แต้ม — แจ้งผู้จัดการ");
    case "BELOW_MIN_SPEND":
      return posText("ยอดบิลยังไม่ถึงขั้นต่ำที่ร้านตั้งไว้ · บิลนี้จะไม่ได้แต้ม");
    case "RATE_TOO_LOW":
      return posText("อัตราสะสมของร้านยังไม่ถึง 1 แต้มที่ยอดนี้ · บิลนี้จะไม่ได้แต้ม — แจ้งผู้จัดการ");
    case "NO_VISIT_POINTS":
      return posText("ร้านตั้งแต้มต่อการซื้อไว้ 0 · บิลนี้จะไม่ได้แต้ม — แจ้งผู้จัดการ");
    default:
      return "";
  }
}

type ReceiptVat = {
  rate: number;
  taxableAmount: number;
  exemptAmount: number;
  vatAmount: number;
  netBeforeVat: number;
  roundingAmount: number;
};

type Receipt = {
  taxRequestUrl?: string | null;
  orderId?: string | null;
  receiptNo?: string | null;
  billNo?: string | null;
  docNo: string | null;
  sourceChannel?: string | null;
  returnEligible?: boolean;
  returnBlockedReason?: "MARKETPLACE_MANAGED" | null;
  saleLocationId?: string | null;
  /** ใบรับคืน/ใบลดหนี้ต้องอ้างถึงใบขายเดิมให้ชัด — ไม่ใช้เลขเดียวกันแบบกำกวม */
  referenceDocNo?: string | null;
  posDeviceId?: string | null;
  orderStatus?: string | null;
  offlineTenderedAt?: string | null;
  offlineSyncedAt?: string | null;
  /** 7.97 — บิลที่ถูกยกเลิก แสดงป้ายต่างจาก "คืนแล้ว" */
  voidedAt?: string | null;
  /** กะที่บิลนี้เกิด — void ได้เฉพาะบิลในกะที่ยังเปิดอยู่ */
  shiftId?: string | null;
  receiptType?: "sale" | "return" | "exchange";
  returnReason?: string | null;
  refundTotal?: number | null;
  lines: CartLine[];
  total: number;
  tendered: number | null;
  change: number | null;
  at: string;
  /** ISO source used to format the customer document without changing staff-facing history timestamps. */
  atIso?: string | null;
  cashier: string;
  storeName: string | null;
  branchCode: string | null;
  posLabel: string | null;
  vatRegistered: boolean;
  /** เลขผู้เสียภาษีของร้าน — มากับ session ไม่ใช่รายบิล */
  taxId: string | null;
  /** ตัวเลขจากใบกำกับที่ออกจริง · null = บิลนี้ไม่มีใบกำกับ (ร้านยังไม่จด VAT) */
  vat: ReceiptVat | null;
  /** ปัดเศษเงินสดที่บวกอยู่ใน total แล้ว — ร้านที่ไม่ได้จด VAT ก็ปัดได้ */
  roundingAmount?: number | null;
  /** เลขคิวรับของ (10.111) — มีเฉพาะบิลขายของเครื่องที่เปิดโหมดคิว */
  pickupQueueLabel?: string | null;
  /** สมาชิก + แต้ม (7.96) — null ทั้งชุดเมื่อบิลนี้ไม่ผูกสมาชิก */
  memberName?: string | null;
  memberNo?: string | null;
  memberPhone?: string | null;
  pointsEarned?: number | null;
  pointsBalance?: number | null;
  pointsExpiring?: number | null;
  pointsExpireAt?: string | null;
  promotionNotes?: string[];
  boardGameTimeNotes?: string[];
  /** ส่วนลดแยกบรรทัดตามที่มา (tier / คูปอง / แต้ม) — ยอดรวมมาจาก server */
  discountLines?: Array<{ source: string; label: string; amount: number; pointsUsed: number }>;
  /** ค่าบริการที่ server บันทึกไว้ รวมค่าเวลาเล่นบอร์ดเกม */
  extraLines?: Array<{ label: string; qty: number; unitAmount: number; amount: number }>;
  paymentLabel: string;
  paymentRef: string | null;
  payments: Array<{
    id?: string;
    method: string;
    label: string;
    amount: number;
    ref: string | null;
    tendered: number | null;
    change: number | null;
  }>;
  refunds?: Array<{
    id: string;
    paymentId: string;
    method: string;
    amount: number;
    status: "PENDING" | "COMPLETED";
    externalRef: string | null;
    posReturnId: string;
    returnMode: "FULL" | "PARTIAL";
    returnNote: string | null;
    returnedAt: string;
  }>;
  returnEvents?: Array<{
    id: string;
    returnMode: "FULL" | "PARTIAL";
    isVoid: boolean;
    refundAmount: number;
    pricingAdjustmentAmount: number;
    remainingAmount: number | null;
    settlementStatus: "PENDING" | "COMPLETED";
    note: string | null;
    returnedAt: string;
    returnedByName: string | null;
    approvedByName: string | null;
    creditNoteNo: string | null;
    items: Array<{
      orderItemId: string;
      sku: string;
      receiptName: string;
      size: string;
      packQty: number;
      refundAmount: number;
    }>;
    refunds: Array<{
      id: string;
      paymentId: string;
      method: string;
      amount: number;
      status: "PENDING" | "COMPLETED";
      externalRef: string | null;
      completedAt: string | null;
      completedByName: string | null;
    }>;
  }>;
};

type ReceiptReturnEvent = NonNullable<Receipt["returnEvents"]>[number];
type ReturnReceiptFilter = "all" | "pending";

type SearchItem = {
  sku: string;
  name: string;
  price: number;
  availableTotal: number;
  availability?: string | null;
  stockTracked?: boolean | null;
  availableSizes: Array<{ size: string; available: number }>;
  /** รูปหลัก (public) — null = ยังไม่ได้แปะรูปให้สินค้าตัวนี้ */
  imageUrl?: string | null;
};

type VariantSelectionPrompt = {
  sku: string;
  productName: string;
  imageUrl?: string | null;
  variants: Array<{
    size: string;
    available: number;
    price: number;
    stockTracked: boolean;
  }>;
};

/**
 * Keep raw keystrokes outside the register-wide component. Barcode wedges still submit
 * immediately on Enter, while human searches update the parent only after a short pause.
 */
type PosProductSearchInputHandle = {
  focus: () => void;
  clear: () => void;
};

const PosProductSearchInput = memo(forwardRef<PosProductSearchInputHandle, {
  lookupMode: boolean;
  onQueryChange: (value: string) => void;
  onSubmit: (value: string) => void;
}>(function PosProductSearchInput({ lookupMode, onQueryChange, onSubmit }, ref) {
  const posText = usePosText();
  const queryTimer = useRef<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const clear = useCallback(() => {
    if (queryTimer.current) window.clearTimeout(queryTimer.current);
    queryTimer.current = null;
    if (inputRef.current) inputRef.current.value = "";
    onQueryChange("");
  }, [onQueryChange]);

  useImperativeHandle(ref, () => ({
    focus: () => inputRef.current?.focus(),
    clear,
  }), [clear]);

  useEffect(() => () => {
    if (queryTimer.current) window.clearTimeout(queryTimer.current);
  }, []);

  return (
    <input
      ref={inputRef}
      autoFocus
      defaultValue=""
      onChange={(event) => {
        const value = event.currentTarget.value;
        if (queryTimer.current) window.clearTimeout(queryTimer.current);
        queryTimer.current = window.setTimeout(() => {
          queryTimer.current = null;
          onQueryChange(value);
        }, 180);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        if (queryTimer.current) window.clearTimeout(queryTimer.current);
        queryTimer.current = null;
        const value = event.currentTarget.value;
        clear();
        onSubmit(value);
      }}
      placeholder={
        lookupMode
          ? posText("เช็คของ — ยิงบาร์โค้ด หรือพิมพ์ชื่อ/รหัสสินค้า")
          : posText("ยิงบาร์โค้ด หรือพิมพ์ชื่อ/รหัสสินค้า แล้วกด Enter")
      }
    />
  );
}));
PosProductSearchInput.displayName = "PosProductSearchInput";

type PosPurchaseHeader = {
  id: string;
  status: "OPEN" | "PARTIAL";
  note: string | null;
  supplier: { id: string; name: string } | null;
  qtyOrdered: number;
  qtyReceived: number;
  createdAt: string;
};

type PosPurchaseDetail = Omit<PosPurchaseHeader, "qtyOrdered" | "qtyReceived"> & {
  items: Array<{
    sku: string;
    size: string;
    qtyOrdered: number;
    qtyReceived: number;
    unitCost: number;
  }>;
};

type StockReceiveDraft = Record<string, { qty: number; lotNo: string; expiryDate: string }>;

type Session = {
  device: {
    id: string;
    code: string;
    name: string | null;
    registeredPosNo: string | null;
    scanner: { mode: "FOCUS" | "PREFIX"; prefixKey: string; suffixKey: string; maxGapMs: number };
  };
  location: { id: string; name: string; branchCode: string; pharmacistName: string | null;
    pickupQueue?: { enabled: boolean; autoHideMinutes: number; showPreparing: boolean; boardMessage: string | null } } | null;
  shift: { id: string; openedAt: string; openingFloat: number } | null;
  shiftReturnSummary: { returnCount: number; returnTotal: number; settledTotal: number; pendingTotal: number; pendingCount: number };
  cashiers: Array<{ id: string; name: string | null; email: string | null; isPharmacist: boolean; hasPin: boolean }>;
  /**
   * ใครกด PIN อนุมัติงานไหนได้ · **คนละชุดกับ `cashiers`** ซึ่งคัดเฉพาะคนที่มี `pos.sell` —
   * ผู้จัดการที่ไม่เคยยืนขายเองไม่มีสิทธิ์นั้น แต่เป็นคนเดียวในร้านที่อนุมัติได้
   */
  approvers: Array<{
    id: string; name: string | null; email: string | null; role: string | null;
    hasPin: boolean; approvals: string[];
  }>;
  purchaseReceivers: Array<{ id: string; name: string | null; email: string | null; role: string | null; hasPin: boolean }>;
  store?: {
    name?: string | null;
    businessHours?: string | null;
    website?: string | null;
    taxId: string | null;
    receiptLanguageMode: ReceiptLanguageMode;
    address?: string | null;
    phone?: string | null;
    logoUrl?: string | null;
    customerDisplayBackgroundUrl?: string | null;
    customerDisplayPromoSlides?: string[];
    customerDisplayPromoIntervalSeconds?: number;
    paymentQr?: { payload: string; accountName: string | null; promptpayId: string | null } | null;
  };
  surface?: "retail" | "restaurant";
  businessArchetype?: string | null;
  vat: {
    registered: boolean;
    priceIncludesVat: boolean;
    rate: number;
    calendarEra: string;
    cashRounding?: CashRounding;
  };
};

type BoardGameCheckout = {
  /** id ของ **กลุ่มบิล** (`9.89`) ไม่ใช่ของโต๊ะ — โต๊ะที่แยกกลุ่มมีบิลรออยู่หลายใบ */
  id: string;
  sessionId: string;
  groupNo: number;
  sessionGroupCount: number;
  tableCode: string;
  tableName: string;
  /** ของที่สั่งเข้าบิลระหว่างเล่น (`9.90`) — server จองไว้แล้วและจะรวมให้ตอนสร้างบิล */
  tabAmount: number;
  /** ยอดที่แพ็กเกจสมาชิกจ่ายแทนไปแล้ว (`9.92`) — บิลเก่ากว่านั้นไม่มีคีย์นี้ */
  passCoveredAmount?: number;
  /** ข้อเสนอค่าเวลาที่ถูกเลือกตอนปิดบิล (`10.3`) — ไม่ส่งกติกาทั้งแคตตาล็อกมาที่ POS */
  offerCode?: string | null;
  offerName?: string | null;
  offerDiscountAmount?: number;
  tabItemCount: number;
  totalDue: number;
  startedAt: string;
  endedAt: string;
  amountDue: number;
  chargeLineCount: number;
};

const METHODS = (posText: PosTranslator = thaiPosText) => ([
  { key: "CASH", label: posText("เงินสด") },
  { key: "QR", label: "QR" },
  { key: "CARD", label: posText("บัตร") },
  { key: "WALLET", label: posText("วอลเล็ท") },
] as const);

const RETURN_REASON_OPTIONS = (posText: PosTranslator = thaiPosText) => ([
  { key: "DAMAGED", label: posText("สินค้าเสียหาย") },
  { key: "WRONG_ITEM", label: posText("หยิบ/ขายผิดรายการ") },
  { key: "CUSTOMER_CHANGE", label: posText("ลูกค้าเปลี่ยนใจ") },
  { key: "PRICE_ERROR", label: posText("ราคาผิด") },
  { key: "QUALITY_ISSUE", label: posText("คุณภาพสินค้า") },
  { key: "OTHER", label: posText("อื่น ๆ") },
] as const);

function baht(n: number) {
  return n.toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/**
 * รูปย่อของสินค้าในจุดที่แคชเชียร์ต้อง "เลือกด้วยตา" (ผลค้นหา + เช็คของ)
 *
 * ไม่มีรูป = แสดงกรอบว่างขนาดเท่ากัน ไม่ใช่ยุบหายไป — ผลค้นหาที่บางแถวมีรูป
 * บางแถวไม่มีแล้วความกว้างของข้อความขยับตามกัน อ่านยากกว่าไม่มีรูปเลยทั้งชุด
 *
 * `onError` ซ่อนรูปที่โหลดไม่ขึ้น (ไฟล์ถูกลบ/สิทธิ์เปลี่ยน) แล้วเหลือกรอบว่าง
 * แทนที่จะปล่อยไอคอนรูปแตกของเบราว์เซอร์ค้างอยู่หน้าเคาน์เตอร์
 */
function ProductThumb({
  url,
  alt,
  size = 44,
  onPreview,
}: {
  url?: string | null;
  alt: string;
  size?: number;
  /** ให้มาแล้วรูปจะกดดูเต็มจอได้ — กรอบเปล่าไม่มีอะไรให้ดู จึงไม่กลายเป็นปุ่ม */
  onPreview?: (url: string) => void;
}) {
  const posText = usePosText();
  const [failed, setFailed] = useState(false);
  const show = typeof url === "string" && url.trim().length > 0 && !failed;
  const clickable = show && typeof onPreview === "function";
  // span role="button" ไม่ใช่ <button> โดยตั้งใจ — การ์ดผลค้นหาที่หุ้มอยู่เป็น
  // <button> อยู่แล้ว ปุ่มซ้อนปุ่มเป็น HTML ที่ไม่ถูกต้อง (เหตุผลเดียวกับที่
  // ชิปเลือกไซซ์ในการ์ดเดียวกันใช้ span มาแต่เดิม)
  const open = (e: { preventDefault: () => void; stopPropagation: () => void }) => {
    // ไม่กันไว้ = กดดูรูปแล้วของเข้าตะกร้าไปด้วย เพราะการ์ดทั้งใบคือปุ่มเพิ่มสินค้า
    e.preventDefault();
    e.stopPropagation();
    onPreview!(url as string);
  };
  return (
    <div
      aria-hidden={show ? undefined : true}
      role={clickable ? "button" : undefined}
      tabIndex={clickable ? 0 : undefined}
      aria-label={clickable ? posText("ดูรูป {v0} เต็มจอ", { v0: alt }) : undefined}
      title={clickable ? posText("กดเพื่อดูรูปเต็มจอ") : undefined}
      onClick={clickable ? open : undefined}
      onKeyDown={
        clickable
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") open(e);
            }
          : undefined
      }
      style={{
        width: size,
        height: size,
        flex: `0 0 ${size}px`,
        borderRadius: 6,
        border: "1px solid var(--posx-line, #eee)",
        background: "var(--posx-surface, #fff)",
        overflow: "hidden",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        cursor: clickable ? "zoom-in" : undefined,
      }}
    >
      {show ? (
        <img
          src={url as string}
          alt={alt}
          onError={() => setFailed(true)}
          style={{ width: "100%", height: "100%", objectFit: "cover" }}
        />
      ) : (
        <svg
          viewBox="0 0 24 24"
          width={size * 0.5}
          height={size * 0.5}
          fill="none"
          stroke="var(--posx-muted, #d9d9d9)"
          strokeWidth="1.8"
        >
          <rect x="3" y="5" width="18" height="14" rx="2" />
          <circle cx="8.5" cy="10" r="1.6" />
          <path d="M21 16l-5-5-4.5 4.5L9 13l-6 6" />
        </svg>
      )}
    </div>
  );
}

/**
 * ชื่อที่ใช้ทุกจุดซึ่งพนักงานต้องแยกบรรทัดสินค้าในบิลเก่า
 *
 * receiptName อย่างเดียวไม่พอ: SKU เดียวกันหลายไซส์มี orderItemId คนละตัว และการกดคืน
 * ผิดแถวจะรับ stock กลับเข้าไซส์ของแถวนั้นจริง ๆ จึงต้องเห็น variant ก่อนกด +/−
 */
function receiptVariantLabel(line: Pick<CartLine, "receiptName" | "size">) {
  const size = String(line.size ?? "").trim();
  return `${line.receiptName}${size && size !== "-" ? ` (${size})` : ""}`;
}

/** ปุ่ม "ทั้งหมด" หมายถึงแต้มที่แลกได้จริง เศษที่ไม่ครบหน่วยต้องคงอยู่ในบัญชี */
function maxWholeRedeemPoints(pointsUsable: number, pointsPerUnit: number): number {
  const usable = Math.max(0, Math.floor(pointsUsable));
  const unit = Math.max(1, Math.floor(pointsPerUnit));
  return Math.floor(usable / unit) * unit;
}

function stockLineKey(sku: string, size: string) {
  return JSON.stringify([sku, size]);
}

/** ตัวเลข VAT ที่ server ส่งมาจากใบกำกับจริง — ไม่มีก็คือไม่มี ห้ามคิดเองจากยอดรวม */
function parseReceiptVat(raw: any): ReceiptVat | null {
  if (!raw || typeof raw !== "object") return null;
  return {
    rate: Number(raw.rate ?? 0),
    taxableAmount: Number(raw.taxableAmount ?? 0),
    exemptAmount: Number(raw.exemptAmount ?? 0),
    vatAmount: Number(raw.vatAmount ?? 0),
    netBeforeVat: Number(raw.netBeforeVat ?? 0),
    roundingAmount: Number(raw.roundingAmount ?? 0),
  };
}

function getReceiptRefundSummary(row: Pick<Receipt, "refunds" | "returnEvents" | "total" | "orderStatus" | "lines">) {
  const refunds = Array.isArray(row.refunds) ? row.refunds : [];
  const returnEvents = Array.isArray(row.returnEvents) ? row.returnEvents : [];
  // allocation คือรายละเอียดเงินจริงที่แม่นที่สุด โดยเฉพาะบิลจ่ายหลายช่องทางซึ่ง
  // การคืนครั้งเดียวอาจสำเร็จบางส่วนและ pending บางส่วน แต่ฐานรุ่นเก่าบางชุดอาจ
  // มี return row แล้วไม่มี allocation ครบ จึง fallback ไปยอดรับคืนของเหตุการณ์
  const refundedTotal = Math.round((refunds.length > 0
    ? refunds.reduce((sum, refund) => sum + Number(refund.amount ?? 0), 0)
    : returnEvents.reduce((sum, event) => sum + Number(event.refundAmount ?? 0), 0)) * 100) / 100;
  const pendingRefundTotal = Math.round((refunds.length > 0
    ? refunds.filter((refund) => refund.status === "PENDING")
      .reduce((sum, refund) => sum + Number(refund.amount ?? 0), 0)
    : returnEvents.filter((event) => event.settlementStatus === "PENDING")
      .reduce((sum, event) => sum + Number(event.refundAmount ?? 0), 0)) * 100) / 100;
  const completedRefundTotal = Math.round((refundedTotal - pendingRefundTotal) * 100) / 100;
  const remainingAfterRefund = Math.max(0, Math.round((Number(row.total ?? 0) - refundedTotal) * 100) / 100);
  const hasReturnedItems = row.orderStatus === "RETURNED"
    || row.lines.some((line) => Number(line.returnedPackQty ?? 0) > 0);
  return {
    refundedTotal,
    pendingRefundTotal,
    completedRefundTotal,
    remainingAfterRefund,
    hasReturnActivity: hasReturnedItems || returnEvents.length > 0 || refundedTotal > 0,
  };
}

/** ยอดที่ยังคืนได้ต่อช่องทาง โดยหักทั้ง allocation ที่สำเร็จแล้วและที่กำลังรอยืนยัน */
function getRefundPaymentOptions(row: Pick<Receipt, "payments" | "refunds">) {
  const allocatedByPayment = new Map<string, number>();
  for (const refund of row.refunds ?? []) {
    allocatedByPayment.set(
      refund.paymentId,
      Math.round(((allocatedByPayment.get(refund.paymentId) ?? 0) + Number(refund.amount ?? 0)) * 100) / 100
    );
  }
  const availableByMethod = new Map<string, number>();
  for (const payment of row.payments ?? []) {
    if (!payment.id) continue;
    const available = Math.max(
      0,
      Math.round((Number(payment.amount ?? 0) - (allocatedByPayment.get(payment.id) ?? 0)) * 100) / 100
    );
    if (available <= 0.001) continue;
    availableByMethod.set(
      payment.method,
      Math.round(((availableByMethod.get(payment.method) ?? 0) + available) * 100) / 100
    );
  }
  return [...availableByMethod.entries()]
    .map(([method, available]) => ({ method, available }))
    .sort((left, right) => posPaymentMethodLabel(left.method).localeCompare(posPaymentMethodLabel(right.method), "th"));
}

function BillHistoryPanel({
  receipt,
  onOpenReturnReceipt,
}: {
  receipt: Receipt;
  onOpenReturnReceipt: (event: ReceiptReturnEvent) => void;
}) {
  const posText = usePosText();
  const returnEvents = [...(receipt.returnEvents ?? [])].sort(
    (a, b) => new Date(a.returnedAt).getTime() - new Date(b.returnedAt).getTime()
  );
  const summary = getReceiptRefundSummary(receipt);
  let cumulativeRefund = 0;

  return (
    <div className="pos-ret-expand">
      <div className="pos-ret-hist-head">
        <div>
          <div className="pos-ret-hist-title">
            {posText("ประวัติบิล") + " "}{receipt.docNo ?? receipt.orderId ?? "POS"}
          </div>
          <div className="pos-ret-hist-sub">{posText("เรียงตามเวลาที่เกิดขึ้นจริง เอกสารขายเดิมจะไม่ถูกแก้ย้อนหลัง")}</div>
        </div>
        <div className="pos-ret-hist-money">
          <div>{posText("ขายเดิม") + " "}<b>฿{baht(receipt.total)}</b></div>
          <div className={`pos-ret-hist-money-net${summary.pendingRefundTotal > 0 ? " pos-ret-hist-money-net--pending" : ""}`}>
            {posText("คืนสะสม ฿")}{baht(summary.refundedTotal)} {" " + posText("· คงเหลือ ฿")}{baht(summary.remainingAfterRefund)}
          </div>
        </div>
      </div>

      <ol className="pos-ret-timeline">
        <li className="pos-ret-event">
          <span className="pos-ret-dot" aria-hidden="true" />
          <div className="pos-ret-event-body">
            <div className="pos-ret-event-row">
              <strong>{posText("ขายสินค้า · ฿")}{baht(receipt.total)}</strong>
              <span className="pos-ret-event-time">{receipt.atIso ? new Date(receipt.atIso).toLocaleString(posText.locale) : receipt.at}</span>
            </div>
            <div className="pos-ret-event-detail">
              {posText("แคชเชียร์") + " "}{receipt.cashier || posText("ไม่พบข้อมูล")}
              {receipt.posLabel ? ` · POS#${receipt.posLabel}` : ""}
            </div>
            <div className="pos-ret-event-detail">
              {(receipt.payments.length > 0 ? receipt.payments : [{
                method: "UNKNOWN", label: receipt.paymentLabel, amount: receipt.total,
                ref: receipt.paymentRef, tendered: receipt.tendered, change: receipt.change,
              }]).map((payment) => (
                <span key={`${payment.method}-${payment.amount}-${payment.ref ?? ""}`} style={{ marginRight: 10 }}>
                  {payment.method === "UNKNOWN" ? payment.label : posPaymentMethodLabel(payment.method, posText.language)} ฿{baht(payment.amount)}{payment.ref ? ` (${payment.ref})` : ""}
                </span>
              ))}
            </div>
          </div>
        </li>

        {returnEvents.length === 0 && (
          <li className="pos-ret-hist-none">{posText("ยังไม่มีรายการคืนหรือยกเลิกบิล")}</li>
        )}

        {returnEvents.map((event) => {
          cumulativeRefund = Math.round((cumulativeRefund + event.refundAmount) * 100) / 100;
          const remaining = event.remainingAmount == null
            ? Math.max(0, Math.round((receipt.total - cumulativeRefund) * 100) / 100)
            : Number(event.remainingAmount);
          const eventTitle = event.isVoid
            ? posText("ยกเลิกบิล")
            : event.returnMode === "FULL" ? posText("คืนสินค้าทั้งบิล") : posText("คืนสินค้าบางรายการ");
          return (
            <li key={event.id} className={`pos-ret-event ${event.isVoid ? "pos-ret-event--void" : "pos-ret-event--return"}`}>
              <span className="pos-ret-dot" aria-hidden="true" />
              <div className="pos-ret-event-body">
                <div className="pos-ret-event-row">
                  <strong>{eventTitle} · ฿{baht(event.refundAmount)}</strong>
                  <span className="pos-ret-event-time">{new Date(event.returnedAt).toLocaleString(posText.locale)}</span>
                </div>
                <div className="pos-ret-event-detail">
                  {posText("ผู้ทำรายการ") + " "}{event.returnedByName ?? posText("ไม่พบข้อมูล")}
                  {event.approvedByName ? posText(" · ผู้อนุมัติ {v0}", { v0: event.approvedByName }) : posText(" · ผู้อนุมัติ —")}
                </div>
                {event.creditNoteNo && (
                  <div className="pos-ret-event-detail">{posText("ใบลดหนี้") + " "}{event.creditNoteNo}</div>
                )}
                {event.note && <div className="pos-ret-event-detail">{posText("เหตุผล:") + " "}{event.note}</div>}
                {event.pricingAdjustmentAmount > 0 && (
                  <div className="pos-ret-event-detail pos-ret-event-detail--warn">
                    {posText("ปรับสิทธิ์ราคาตามจำนวน ฿")}{baht(event.pricingAdjustmentAmount)} {" " + posText("· ยอดคงเหลือหลังประเมินราคาใหม่ ฿")}{baht(remaining)}
                  </div>
                )}
                {event.items.length > 0 && (
                  <div className="pos-ret-event-items">
                    {event.items.map((item) => (
                      <div key={`${event.id}-${item.orderItemId}`} className="pos-ret-event-item">
                        <span>{item.packQty}× {item.receiptName}{item.size ? ` (${item.size})` : ""}</span>
                        <span>฿{baht(item.refundAmount)}</span>
                      </div>
                    ))}
                  </div>
                )}
                {!event.isVoid && (
                  <button
                    type="button"
                    className="pos-ret-btn pos-ret-btn--sm"
                    onClick={() => onOpenReturnReceipt(event)}
                    style={{ marginTop: 8 }}
                  >
                    {posText("ดูใบรับคืนรายการนี้") + " "}</button>
                )}
                {event.refunds.map((refund) => (
                  <div
                    key={refund.id}
                    className={`pos-ret-event-refund${refund.status === "COMPLETED" ? " pos-ret-event-refund--ok" : ""}`}
                  >
                    <span>
                      {posText("คืนเงิน") + " "}{posPaymentMethodLabel(refund.method, posText.language)} ฿{baht(refund.amount)} · {refund.status === "COMPLETED" ? posText("สำเร็จ") : posText("รอยืนยัน")}
                    </span>
                    <span className="pos-ret-event-refund-by">
                      {refund.completedByName ? posText("ยืนยันโดย {v0}", { v0: refund.completedByName }) : ""}
                      {refund.externalRef ? posText("{v0}อ้างอิง {v1}", { v0: refund.completedByName ? " · " : "", v1: refund.externalRef }) : ""}
                      {refund.completedAt ? `${refund.completedByName || refund.externalRef ? " · " : ""}${new Date(refund.completedAt).toLocaleString(posText.locale)}` : ""}
                    </span>
                  </div>
                ))}
                <div className="pos-ret-event-remaining">{posText("ยอดคงเหลือหลังรายการนี้ ฿")}{baht(remaining)}</div>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

type IncomingRestaurantOrder = {
  id: string;
  channel: string;
  customerRef: string | null;
  status: "PAID" | "PACKING";
  fulfillmentType: "DELIVERY" | "PICKUP";
  promisedAt: string | null;
  amountDue: number;
  createdAt: string;
  provider: "GRABFOOD" | "LINEMAN" | "FOODPANDA" | null;
  providerDisplayNumber: string | null;
  deliveryStatus: string | null;
  providerStatus: string | null;
  deliveryPaymentStatus: string | null;
  acceptanceDeadlineAt: string | null;
  scheduledFulfillmentAt: string | null;
  riderEtaAt: string | null;
  providerCommandStatus: string | null;
  providerCommandError: string | null;
  // qty is the quantity still live on the order, in the same unit cancel_lines expects.
  items: Array<{ orderItemId: string; sku: string; name: string; size: string; qty: number; unitName: string | null; modifierCodes: string[] }>;
};
type IncomingRefund = { id: string; orderId: string; amount: number; method: string; channel: string; customerRef: string | null; cancelledBy: string | null; createdAt: string };

function incomingHttpFailure(response: Response, body: any, method: "GET" | "POST") {
  if ([401, 403, 404, 408, 429].includes(response.status) || response.status >= 500)
    return describeTransportFailure(response.status, typeof navigator === "undefined" ? true : navigator.onLine, method);
  if (typeof body?.status === "string") return describeFailure(body);
  if (body?.error || body?.reason) return String(body.error ?? body.reason);
  return describeTransportFailure(
    response.status,
    typeof navigator === "undefined" ? true : navigator.onLine,
    method,
  );
}

function incomingRequestFailure(error: unknown, method: "GET" | "POST") {
  // Errors thrown after receiving a response have already been translated above. Browser network
  // and abort errors have no trustworthy status/body, so do not leak "Failed to fetch"/AbortError.
  if (error instanceof Error && error.name !== "TypeError" && error.name !== "AbortError" && error.message) {
    return error.message;
  }
  return describeTransportFailure(
    0,
    typeof navigator === "undefined" ? true : navigator.onLine,
    method,
  );
}

export default function PosPage() {
  const posText = usePosText();
  const receiptPrinter = useReceiptPrinter();
  const {
    embedded,
    initialTab,
    initialToken,
    initialCashierId,
    initialPin,
    refreshSignal = 0,
    onTabChange,
    onShiftChange,
    onUnpair,
    suppressCustomerDisplay,
    onBoardGameCheckout,
    onServiceCallsChange,
    onIncomingOrdersChange,
    onIncomingFeedHealthChange,
  } = useContext(PosWorkspaceContext);
  const [token, setToken] = useState<string>(initialToken);
  const [deviceStorageNamespace, setDeviceStorageNamespace] = useState<string>("");
  const [tokenInput, setTokenInput] = useState("");
  const [pairingCodeBusy, setPairingCodeBusy] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const receiptLanguageMode = session?.store?.receiptLanguageMode ?? "th";
  const receiptText = (thai: string, english: string) => receiptLabel(receiptLanguageMode, thai, english);
  const receiptAt = (row: Receipt) => row.atIso
    ? new Date(row.atIso).toLocaleString(receiptLocale(receiptLanguageMode))
    : row.at;
  const [sessionError, setSessionError] = useState<string>("");
  // token ที่เก็บไว้ใช้ไม่ได้แล้ว (เครื่องถูกปิด/ออก token ใหม่/ใส่ผิด)
  const [tokenRejected, setTokenRejected] = useState(false);
  const [loadingSession, setLoadingSession] = useState(true);
  const [desktopClient, setDesktopClient] = useState(false);
  const [cashierId, setCashierId] = useState<string>(initialCashierId);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [hidCapturing, setHidCapturing] = useState(false);
  const keyboardWedgeStateRef = useRef<KeyboardWedgeState>(IDLE_KEYBOARD_WEDGE_STATE);
  const scanTaskQueueRef = useRef<Promise<void>>(Promise.resolve());
  const scanHandlerRef = useRef<(code: string, source: ScanSource, size?: string | null) => Promise<void>>(async () => {});
  const enqueueScan = useCallback((code: string, source: ScanSource, size?: string | null) => {
    // Bind the context-aware handler at arrival time. A slow preceding lookup
    // must not reroute this scan into another tab if the operator switches tabs
    // while the queue is draining.
    const handlerAtArrival = scanHandlerRef.current;
    const run = () => handlerAtArrival(code, source, size);
    scanTaskQueueRef.current = scanTaskQueueRef.current.then(run, run);
  }, []);
  const submitManualScan = useCallback((code: string) => {
    enqueueScan(code, "manual");
  }, [enqueueScan]);
  const [notice, setNotice] = useState<{ type: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [payments, setPayments] = useState<PosPaymentDraft[]>([
    { id: "pay-1", method: "CASH", amount: "", tendered: "", ref: "" },
  ]);
  // PIN อยู่ในหน่วยความจำเท่านั้น — ไม่ลง localStorage เพราะเครื่องหน้าร้าน
  // เปิดค้างทั้งวันและใครก็เปิด devtools ดูได้
  const [pin, setPin] = useState<string>(initialPin);
  const [openingFloat, setOpeningFloat] = useState<string>("");
  const [countedCash, setCountedCash] = useState<string>("");
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  // โหมดเช็คของ: ยิงแล้วดูราคา/ยอดคงเหลือ โดยไม่เพิ่มลงตะกร้า
  // แคชเชียร์ต้องตอบลูกค้าได้ว่า "ของหมดไหม" โดยไม่ต้องเข้าหลังบ้าน และไม่ต้อง
  // แกล้งเพิ่มลงตะกร้าแล้วลบทิ้ง ซึ่งเสี่ยงขายพลาด
  const [lookupMode, setLookupMode] = useState(false);
  const [lookup, setLookup] = useState<ScanHit | null>(null);
  const [modifierHit, setModifierHit] = useState<ScanHit | null>(null);
  const [selectedModifierCodes, setSelectedModifierCodes] = useState<string[]>([]);
  const [returnPanelOpen, setReturnPanelOpen] = useState(false);
  const [tab, setTab] = useState<PosTab>(initialTab);
  const handledRefreshSignal = useRef(refreshSignal);
  const [incomingOrders, setIncomingOrders] = useState<IncomingRestaurantOrder[]>([]);
  const [incomingRefunds, setIncomingRefunds] = useState<IncomingRefund[]>([]);
  const [incomingLoading, setIncomingLoading] = useState(false);
  const [incomingFeedHealth, setIncomingFeedHealth] = useState<PosIncomingFeedHealth>({
    status: "CHECKING",
    error: null,
  });
  const [restaurantOrdersPaused, setRestaurantOrdersPaused] = useState(false);
  const [deliveryPlatformsPaused, setDeliveryPlatformsPaused] = useState(false);
  const [deliveryIntakeState, setDeliveryIntakeState] = useState<"ACCEPTING" | "PARTIAL" | "PAUSED">("ACCEPTING");
  const [deliveryPauseControlledElsewhere, setDeliveryPauseControlledElsewhere] = useState(false);
  const [deliveryPauseNeedsManualAction, setDeliveryPauseNeedsManualAction] = useState(false);
  // เสียง/รอบอัตโนมัติของ "ออร์เดอร์เข้า" — ดูเหตุผลที่ useLiveRefresh ด้านล่าง
  // เปิดใช้เฉพาะร้านอาหาร — จอค้าปลีกของร้านทั่วไปไม่มีเหตุการณ์ไหนให้ดัง การสร้าง
  // AudioContext ทิ้งไว้จึงเป็นการแตะเครื่องเสียงของแท็บเล็ตโดยไม่ได้อะไรกลับมา
  const alerts = useOrderAlerts(session?.businessArchetype === "restaurant");
  const [alertSettingsOpen, setAlertSettingsOpen] = useState(false);
  const knownIncomingActionKeys = useRef<Set<string> | null>(null);
  const incomingRepeatRef = useRef<AlertRepeatState>(IDLE_ALERT_REPEAT);
  const incomingRequestSequenceRef = useRef(0);
  const incomingAppliedSequenceRef = useRef(0);
  const posPageVisible = usePageVisible();
  const incomingWaitingCount = incomingOrders.filter((row) => row.status === "PAID").length;
  const incomingActionsDisabled = incomingLoading || incomingFeedHealth.status !== "LIVE";
  // แท็บที่เป็นของประเภทร้าน — ออเดอร์เข้ามีเฉพาะร้านอาหาร · โต๊ะ/เวลามีเฉพาะร้านบอร์ดเกม
  // แท็บที่กดแล้วไม่มีอะไรให้ทำคือแท็บที่สอนให้คนเลิกเชื่อแท็บที่เหลือ
  const visiblePosTabs = useMemo(() => {
    const archetype = session?.businessArchetype ?? null;
    return POS_TABS(posText).filter((item) => {
      if (item.key === "incoming") return archetype === "restaurant";
      if (item.key === "boardgame") return archetype === "board_game_cafe";
      return true;
    });
  }, [posText, session?.businessArchetype]);
  const incomingApiStatus: "checking" | "online" | "offline" | undefined = session?.businessArchetype !== "restaurant"
    ? undefined
    : incomingFeedHealth.status === "LIVE"
      ? "online"
      : incomingFeedHealth.status === "STALE" ? "offline" : "checking";

  // Desktop renderer owns the persistent shell and authentication step. Keep this established
  // workspace in sync with that shell instead of making the operator select themselves twice.
  // The PIN still stays in memory only and every mutation is re-authorized by the server.
  useEffect(() => {
    if (!embedded) return;
    setTab(initialTab);
    setCashierId(initialCashierId);
    setPin(initialPin);
  }, [embedded, initialCashierId, initialPin, initialTab]);

  useEffect(() => {
    if (embedded) onTabChange?.(tab);
  }, [embedded, onTabChange, tab]);

  useEffect(() => {
    if (embedded && session) onShiftChange?.(Boolean(session.shift));
  }, [embedded, onShiftChange, session]);
  // ทุกบิลผูกกับคนนี้ — ต้องเห็นบนแถบบนตลอด ไม่ใช่ซ่อนอยู่ในแท็บตั้งค่า
  const currentCashierName = useMemo(() => {
    const found = (session?.cashiers ?? []).find((c) => c.id === cashierId);
    return found ? found.name || found.email || "" : "";
  }, [session?.cashiers, cashierId]);
  const [recentOpen, setRecentOpen] = useState(false);
  const [historyOrderId, setHistoryOrderId] = useState<string | null>(null);
  const [highlightedReceiptOrderId, setHighlightedReceiptOrderId] = useState<string | null>(null);
  const receiptCardRefs = useRef<Record<string, HTMLElement | null>>({});
  // เครื่องพิมพ์ ESC/POS: จำที่เลือกไว้ ไม่ต้องเลือกใหม่ทุกเช้า
  // ถ้าไม่มี/เบราว์เซอร์ไม่รองรับ → กลับไปใช้ print dialog เหมือนเดิม
  const [printerReady, setPrinterReady] = useState(false);
  // สแกนด้วยกล้องมือถือ — โหมดเทส/เดโมที่ยังไม่มีเครื่องสแกนจริง
  // เช็คการรองรับหลัง mount เท่านั้น (ไม่เช็คตอน SSR) กันปุ่มโผล่มาแล้วหายตอน hydrate
  const [cameraSupported, setCameraSupported] = useState(false);
  const [cameraModalOpen, setCameraModalOpen] = useState(false);
  const [cameraError, setCameraError] = useState("");
  // เบราว์เซอร์ที่ไม่มี BarcodeDetector ต้องโหลดตัวถอดรหัสก่อนเริ่มสแกน —
  // บอกให้เห็นว่ากำลังเตรียมอยู่ ไม่ใช่กล้องค้าง
  const [cameraPreparing, setCameraPreparing] = useState(false);
  const cameraVideoRef = useRef<HTMLVideoElement>(null);
  // รูปสินค้าที่กางเต็มจอ — รูปย่อ 44px อ่านฉลากไม่ออก (กลิ่น/สูตร/ขนาดเป็น
  // ตัวหนังสือบนแพ็ก) แต่เป็นข้อมูลที่ตัดสินว่าหยิบถูกตัวหรือไม่
  const [imagePreview, setImagePreview] = useState<{ url: string; label: string } | null>(null);

  useEffect(() => {
    void findRememberedPrinter().then((d) => setPrinterReady(Boolean(d)));
    setCameraSupported(isCameraScanSupported());
  }, []);
  // ใบเสร็จตัวเต็มเป็น "เอกสารสำหรับพิมพ์" ไม่ใช่ของที่ต้องอ่านบนจอ →
  // อยู่ใน modal เปิดเมื่อกดดู/พิมพ์บิลเก่าเท่านั้น
  const [receiptModalOpen, setReceiptModalOpen] = useState(false);
  // บิลที่เพิ่งขายจบ — แสดงผลในคอลัมน์ขวาแทนแผงจ่ายเงิน (จุดที่เพิ่งกดปุ่ม)
  // ไม่ใช้ modal เพราะต้องกดปิดทุกบิล = เพิ่ม 1 แตะต่อลูกค้า 1 คน
  const [justSold, setJustSold] = useState<
    { docNo: string | null; change: number | null; total: number; kitchenTickets: number;
      id: string; completedAt: number; tendered: number | null; memberAttached: boolean; memberName: string | null;
      pointsEarned: number | null; pointsBalance: number | null; taxRequestUrl: string | null;
      pickupQueueLabel: string | null; pickupQueueError: string | null } | null
  >(null);
  // เลขคิวรับของ (10.111) — สวิตช์ของเครื่องนี้ ไม่ใช่ของทั้งร้าน (เครื่องเคาน์เตอร์กาแฟออกเลข
  // เครื่องขายของหน้าร้านข้าง ๆ ไม่ต้องออก) · refresh บังคับให้แผงคิวดึงเลขใหม่ทันทีหลังขาย
  const [pickupQueueEnabled, setPickupQueueEnabled] = useState(false);
  const pickupQueueActive = pickupQueueEnabled || session?.location?.pickupQueue?.enabled === true;
  const [pickupQueueRefresh, setPickupQueueRefresh] = useState(0);
  // true = บิลนี้จ่ายเงินสดล้วนวิธีเดียว → ใช้ฟอร์มย่อ (ช่องเดียว + ปุ่มเงินด่วน)
  // ---- สมาชิก + แต้ม (7.96) ----
  const [member, setMember] = useState<PosMember | null>(null);
  const [memberQuery, setMemberQuery] = useState("");
  const [memberResults, setMemberResults] = useState<PosMember[]>([]);
  const [memberSearching, setMemberSearching] = useState(false);
  const [pointsToRedeem, setPointsToRedeem] = useState<string>("");
  // แผงปรับจำนวนแต้มโผล่หลังพนักงานกด "ใช้แต้ม" เท่านั้น — บิลส่วนใหญ่ไม่แลกแต้ม
  // การโชว์ช่องกรอกไว้ตลอดทำให้แถวรุงรังและกดผิดตอนรีบ
  const [redeemOpen, setRedeemOpen] = useState(false);
  // คูปองใช้ร่วมกับส่วนลดสมาชิกได้ — server เป็นคนตรวจกฎของโค้ด (ยอดขั้นต่ำ/
  // จำนวนครั้ง/ต่อคน) จอแค่ส่งโค้ดไปแล้วแสดงผล
  const [couponCode, setCouponCode] = useState("");
  // แบบหน้าขายวางคูปองเป็น action รอง ไม่ใช่ช่องกรอกที่กินพื้นที่ทุกบิล
  const [couponOpen, setCouponOpen] = useState(false);
  // ลูกค้า/คูปอง/ส่วนลดเป็นข้อมูลเสริมของบิล ไม่ควรเบียดวิธีรับเงินที่ใช้ทุกบิล
  // ค่าเริ่มต้นจึงยุบไว้ แต่แถวสรุปยังบอกลูกค้าที่เลือกและยอดลดปัจจุบันเสมอ
  const [customerDiscountOpen, setCustomerDiscountOpen] = useState(false);
  // ---- ส่วนลดมือ ----
  // เก็บ "ที่ขอ" แยกจาก "ที่อนุมัติแล้ว" โดยตั้งใจ: พนักงานพิมพ์จำนวนได้ตลอด แต่ยอด
  // จะเข้าไปคิดในพรีวิว/บิลก็ต่อเมื่อหัวหน้ากด PIN ผ่านแล้วเท่านั้น ถ้าใช้ตัวแปรเดียว
  // จอจะโชว์ยอดลดให้ลูกค้าเห็นตั้งแต่ยังไม่มีใครอนุมัติ
  const [discountOpen, setDiscountOpen] = useState(false);
  const [discountDraft, setDiscountDraft] = useState("");
  const [discountReasonDraft, setDiscountReasonDraft] = useState("");
  const [discountApproverId, setDiscountApproverId] = useState("");
  const [discountApproverPin, setDiscountApproverPin] = useState("");
  const [discountError, setDiscountError] = useState<string | null>(null);
  // PIN ผู้อนุมัติอยู่ในหน่วยความจำอย่างเดียวเหมือน PIN คนขาย — ไม่เขียนลง
  // localStorage เด็ดขาด (recovery record ของบิลค้างก็ตัด pin ออกด้วย)
  const [approvedDiscount, setApprovedDiscount] = useState<
    { amount: number; reason: string; approverId: string; approverPin: string; approverName: string } | null
  >(null);
  const [memberPreview, setMemberPreview] = useState<MemberPreview | null>(null);
  const [memberPreviewAppliedKey, setMemberPreviewAppliedKey] = useState<string | null>(null);
  // ---- ขายเชื่อ / ลูกหนี้ (9.30) ----
  // โหลดเมื่อผูกลูกค้ากับบิล · null = ยังไม่รู้/ไม่มีบัญชี → ปุ่ม "ขายเชื่อ" ไม่โผล่เลย
  // (ปุ่มที่กดแล้วโดนปฏิเสธทุกครั้งแย่กว่าปุ่มที่ไม่มี — แคชเชียร์เรียนรู้ว่าจอโกหก)
  const [arAccount, setArAccount] = useState<ArAccountView | null>(null);
  // ผู้อนุมัติปล่อยเชื่อ — โผล่เฉพาะเมื่อ server ตอบว่าคนขายไม่มีสิทธิ์ (ar.sell)
  // PIN อยู่ในหน่วยความจำอย่างเดียวเหมือน PIN อื่นทั้งหมด ห้ามลง localStorage
  const [creditApproverOpen, setCreditApproverOpen] = useState(false);
  const [creditApproverId, setCreditApproverId] = useState("");
  const [creditApproverPin, setCreditApproverPin] = useState("");
  // ฟอร์มรับชำระหนี้ที่เคาน์เตอร์
  const [collectOpen, setCollectOpen] = useState(false);
  const [collectAmount, setCollectAmount] = useState("");
  const [collectMethod, setCollectMethod] = useState("CASH");
  const [collectRef, setCollectRef] = useState("");
  // ---- พักบิล / เงินลิ้นชัก / ยกเลิกบิล / สรุปกะ (7.97) ----
  const [parked, setParked] = useState<ParkedSale[]>([]);
  const [parkLabel, setParkLabel] = useState("");
  const [parkOpen, setParkOpen] = useState(false);
  const [parkError, setParkError] = useState<string | null>(null);
  const [parkBusy, setParkBusy] = useState(false);
  const parkBusyRef = useRef(false);
  const [pharmacyReviewLink, setPharmacyReviewLink] = useState<PharmacyReviewLink | null>(null);
  // หลักฐานทางคลินิก (9.25) — เคาน์เตอร์ "เขียนได้ อ่านไม่ได้" โดยตั้งใจ:
  // แคชเชียร์ถ่ายใบสั่งยาที่ลูกค้ายื่นให้เข้าระบบได้ แต่การเปิดดูย้อนหลังต้องมี
  // pharmacy.evidence.read (เภสัชกร/แอดมิน) ไม่ใช่ใครก็เปิดดูใบสั่งยาคนอื่นจากเครื่องขาย
  const [evidenceBusy, setEvidenceBusy] = useState(false);
  const [evidenceNote, setEvidenceNote] = useState("");
  const [evidenceAdded, setEvidenceAdded] = useState(0);
  const [pharmacyReviewOffer, setPharmacyReviewOffer] = useState<{ requiresSafetyCheck: boolean } | null>(null);
  const [pharmacyReviewBusy, setPharmacyReviewBusy] = useState(false);
  // ---- เภสัชกรอนุมัติที่เครื่อง (9.29) ----------------------------------
  // ร้านยาทั่วไปไม่ได้ส่งเคสเข้าคิวทุกครั้ง — เภสัชกรยืนอยู่ตรงนั้น ดูของแล้วกด PIN
  // อนุมัติเลย · เก็บ "ที่อนุมัติแล้ว" แยกจากช่องกรอกเหมือนส่วนลดมือ และ PIN อยู่ใน
  // หน่วยความจำอย่างเดียว ไม่ลง localStorage (เครื่องหน้าร้านเปิดค้างทั้งวัน)
  const [pharmacistAuthOffer, setPharmacistAuthOffer] = useState<
    { status: string; sku: string | null } | null
  >(null);
  const [pharmacistAuthId, setPharmacistAuthId] = useState("");
  const [pharmacistAuthPin, setPharmacistAuthPin] = useState("");
  const [pharmacistAuthNote, setPharmacistAuthNote] = useState("");
  const [pharmacistAuthError, setPharmacistAuthError] = useState<string | null>(null);
  const [pharmacistAuth, setPharmacistAuth] = useState<
    { userId: string; pin: string; name: string; note: string } | null
  >(null);
  const [cashMoves, setCashMoves] = useState<CashMovement[]>([]);
  const [cashMoveDir, setCashMoveDir] = useState<"IN" | "OUT">("OUT");
  const [cashMoveAmount, setCashMoveAmount] = useState("");
  const [cashMoveReason, setCashMoveReason] = useState("");
  const [cashMoveExternalConfirmed, setCashMoveExternalConfirmed] = useState(false);
  const [cashApproverId, setCashApproverId] = useState("");
  const [cashApproverPin, setCashApproverPin] = useState("");
  // ค่าใช้จ่ายเงินสดย่อยแยกจาก movement ทั่วไป เพื่อไม่เอาการนำฝากธนาคาร
  // หรือย้ายเงินทอนมานับเป็นต้นทุนของร้าน
  const [expenses, setExpenses] = useState<PosExpense[]>([]);
  const [expenseMode, setExpenseMode] = useState<PosExpenseEntryMode>("DIRECT");
  const [canUsePersonalFunds, setCanUsePersonalFunds] = useState(false);
  const [canManagePettyCash, setCanManagePettyCash] = useState(false);
  const [expenseAccessError, setExpenseAccessError] = useState<string | null>(null);
  const [pettyCashBalance, setPettyCashBalance] = useState(0);
  const [pettyCashEntries, setPettyCashEntries] = useState<PosPettyCashLedgerEntry[]>([]);
  const [pettyFundSource, setPettyFundSource] = useState<"OWNER_PERSONAL" | "BUSINESS_ACCOUNT">("OWNER_PERSONAL");
  const [pettyFundAmount, setPettyFundAmount] = useState("");
  const [pettyFundReason, setPettyFundReason] = useState("");
  const [pettyFundEvidence, setPettyFundEvidence] = useState("");
  const [expenseCategory, setExpenseCategory] = useState<PosExpenseCategory>("INGREDIENTS");
  const [expenseDescription, setExpenseDescription] = useState("");
  const [expensePayee, setExpensePayee] = useState("");
  const [expenseAmount, setExpenseAmount] = useState("");
  const [expenseReceiptRef, setExpenseReceiptRef] = useState("");
  const [expenseApproverId, setExpenseApproverId] = useState("");
  const [expenseApproverPin, setExpenseApproverPin] = useState("");
  const [settleExpenseId, setSettleExpenseId] = useState<string | null>(null);
  const [settleActualAmount, setSettleActualAmount] = useState("");
  const [settleReceiptRef, setSettleReceiptRef] = useState("");
  const [settleApproverId, setSettleApproverId] = useState("");
  const [settleApproverPin, setSettleApproverPin] = useState("");
  const [voidTarget, setVoidTarget] = useState<string | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const [voidApproverId, setVoidApproverId] = useState("");
  const [voidApproverPin, setVoidApproverPin] = useState("");
  const [shiftReport, setShiftReport] = useState<ShiftReport | null>(null);
  const [shiftHistory, setShiftHistory] = useState<ShiftHistoryItem[]>([]);
  const [shiftHistoryLoaded, setShiftHistoryLoaded] = useState(false);
  const [shiftExportBusy, setShiftExportBusy] = useState(false);
  const [noSaleReason, setNoSaleReason] = useState("");
  // ---- มัดจำ / ค้างชำระ (9.0) ----
  const [deposits, setDeposits] = useState<PosDeposit[]>([]);
  const [depositCandidateOrders, setDepositCandidateOrders] = useState<PosDepositCandidateOrder[]>([]);
  const [depositOrderId, setDepositOrderId] = useState("");
  /**
   * ยอดของช่อง "จำนวนเงิน" ในกลุ่มบิลที่มีอยู่แล้ว (รับครั้งแรก/รับเพิ่ม/รับยอดคงเหลือ)
   * — เลือกบิลแล้วค่านี้ถูกเขียนทับด้วยยอดค้างของบิลนั้นโดยตั้งใจ
   */
  const [depositAmount, setDepositAmount] = useState("");
  /**
   * ยอดมัดจำของบิลใหม่ที่กำลังสร้างจากตะกร้า — แยกตัวแปรจากช่องข้างบนโดยตั้งใจ
   *
   * เดิมใช้ตัวเดียวกัน ผลคือการเลือกบิลในรายการไปล้างยอดที่แคชเชียร์พิมพ์ไว้สำหรับ
   * ตะกร้าทิ้งเงียบ ๆ (และในทางกลับกัน ยอดของตะกร้าไหลไปโผล่ในปุ่มรับมัดจำของบิลอื่น)
   * สองเลขนี้เป็นคนละจำนวนของคนละบิล การใช้ที่เก็บร่วมกันจึงผิดตั้งแต่ความหมาย
   */
  const [cartDepositAmount, setCartDepositAmount] = useState("");
  /** ชื่อลูกค้า/โน้ต + วันรับของ ของบิลมัดจำใหม่ — คือสิ่งที่ทำให้หาใบนี้เจอทีหลัง */
  const [cartDepositNote, setCartDepositNote] = useState("");
  const [cartDepositDueAt, setCartDepositDueAt] = useState("");
  /** ค้นมัดจำจากสิ่งที่ลูกค้าถือมา — ค้นทั้งร้าน ไม่ใช่แค่สาขาของเครื่องนี้ */
  const [depositSearch, setDepositSearch] = useState("");
  const [depositSearchResults, setDepositSearchResults] = useState<PosDeposit[]>([]);
  const [depositSearched, setDepositSearched] = useState(false);
  /** บิลที่ค้นในแท็บคืนแล้วปรากฏว่าเป็นมัดจำ — ของยังไม่ได้ส่งมอบ จึงคืนไม่ได้ */
  const [recentDepositMatches, setRecentDepositMatches] = useState<PosDeposit[]>([]);
  const [cartDepositMethod, setCartDepositMethod] = useState("CASH");
  const [depositMethod, setDepositMethod] = useState("CASH");
  const [depositReason, setDepositReason] = useState("");
  const [depositOutcome, setDepositOutcome] = useState<"CANCELLED" | "FORFEITED">("CANCELLED");
  const [depositCashFrom, setDepositCashFrom] = useState<"DRAWER" | "OTHER">("DRAWER");
  const depositRequestRef = useRef<{ signature: string; key: string } | null>(null);
  const pharmacyReviewRequestRef = useRef<{ signature: string; key: string } | null>(null);
  const cashMovementRequestRef = useRef<{ signature: string; key: string } | null>(null);
  const expenseCreateRequestRef = useRef<{ signature: string; key: string } | null>(null);
  const expenseSettleRequestRef = useRef<{ signature: string; key: string } | null>(null);
  const pettyFundRequestRef = useRef<{ signature: string; key: string } | null>(null);
  // กัน response ของพนักงานคนก่อนกลับมาทับสิทธิ์/ยอดหลังเปลี่ยนผู้ขาย
  const expenseRefreshSeqRef = useRef(0);
  const openingFloatRef = useRef<HTMLInputElement>(null);
  const countedCashRef = useRef<HTMLInputElement>(null);
  const cashMoveAmountRef = useRef<HTMLInputElement>(null);
  const cashMoveReasonRef = useRef<HTMLInputElement>(null);
  const cashApproverSelectRef = useRef<HTMLSelectElement>(null);
  const cashApproverPinRef = useRef<HTMLInputElement>(null);
  const expenseDescriptionRef = useRef<HTMLInputElement>(null);
  const expenseAmountRef = useRef<HTMLInputElement>(null);
  const expenseReceiptRefRef = useRef<HTMLInputElement>(null);
  const expenseApproverSelectRef = useRef<HTMLSelectElement>(null);
  const expenseApproverPinRef = useRef<HTMLInputElement>(null);
  const pettyFundAmountRef = useRef<HTMLInputElement>(null);
  const pettyFundReasonRef = useRef<HTMLInputElement>(null);
  const pettyFundEvidenceRef = useRef<HTMLInputElement>(null);
  const settleActualAmountRef = useRef<HTMLInputElement>(null);
  const settleReceiptRefRef = useRef<HTMLInputElement>(null);
  const settleApproverSelectRef = useRef<HTMLSelectElement>(null);
  const settleApproverPinRef = useRef<HTMLInputElement>(null);
  const noSaleReasonRef = useRef<HTMLInputElement>(null);
  // เพิ่มทีหลัง (แก้ "message เด้งแต่ต้องกวาดตาหาช่องเอง") — ผู้ขาย+PIN แถบบนใช้ร่วมกัน
  // ทุกแอ็กชันที่เช็ค cashierId/pin เป็นด่านแรก (12+ จุด) จึงมีแค่ ref เดียวของแต่ละช่อง
  const cashierSelectRef = useRef<HTMLSelectElement>(null);
  const pinRef = useRef<HTMLInputElement>(null);
  const voidReasonRef = useRef<HTMLInputElement>(null);
  const voidApproverSelectRef = useRef<HTMLSelectElement>(null);
  const voidApproverPinRef = useRef<HTMLInputElement>(null);
  const blindReasonRef = useRef<HTMLInputElement>(null);
  const blindApproverSelectRef = useRef<HTMLSelectElement>(null);
  const blindApproverPinRef = useRef<HTMLInputElement>(null);
  const discountAmountRef = useRef<HTMLInputElement>(null);
  const discountReasonRef = useRef<HTMLInputElement>(null);
  const discountApproverSelectRef = useRef<HTMLSelectElement>(null);
  const discountApproverPinRef = useRef<HTMLInputElement>(null);
  const pharmacistAuthSelectRef = useRef<HTMLSelectElement>(null);
  const pharmacistAuthPinRef = useRef<HTMLInputElement>(null);
  // ฟอร์มคืนสินค้ากางได้ทีละใบเท่านั้น (returnPanelOrderId) — ref ชุดเดียวจึงพอ
  // ใช้ร่วมกับทุกแถวได้ เพราะมีแค่ panel เดียวอยู่ใน DOM ณ เวลาใดเวลาหนึ่ง
  const returnReasonSelectRef = useRef<HTMLSelectElement>(null);
  const returnNoteInputRef = useRef<HTMLInputElement>(null);
  const refundMethodSelectRef = useRef<HTMLSelectElement>(null);
  const approvalUserSelectRef = useRef<HTMLSelectElement>(null);
  const approvalPinRef = useRef<HTMLInputElement>(null);
  // ---- ส่งใบเสร็จ (8.6) ----
  // ---- ค่าบริการ/ค่าถุง (8.6) ----
  // ไม่ใช่สินค้าในคลัง จึงไม่อยู่ในตะกร้า แต่ต้องรวมในยอดที่ลูกค้าจ่าย
  const [extraLines, setExtraLines] = useState<Array<{ label: string; unitAmount: string }>>([]);
  const [openItems, setOpenItems] = useState<Array<{
    label: string; qty: string; unitAmount: string; vatCategory: "V" | "N" | "";
  }>>([]);
  const [boardGameCheckoutId, setBoardGameCheckoutId] = useState("");
  const [boardGameCheckout, setBoardGameCheckout] = useState<BoardGameCheckout | null>(null);
  const [boardGameCheckoutLoading, setBoardGameCheckoutLoading] = useState(false);
  // The address belongs to the bill it was typed for, never to the next receipt that opens.
  const [receiptToDraft, setReceiptToDraft] = useState({ orderId: "", to: "" });
  const [sendingReceipt, setSendingReceipt] = useState(false);
  // ---- คืนไม่มีใบเสร็จ (8.2) ----
  const [blindOpen, setBlindOpen] = useState(false);
  const [blindReason, setBlindReason] = useState("");
  const [blindApproverId, setBlindApproverId] = useState("");
  const [blindApproverPin, setBlindApproverPin] = useState("");
  // One open attempt per cashier. An unanswered one outlives the panel: starting over with a new key pays twice.
  const blindReturnRequestRef = useRef<Record<string, { signature: string; key: string; body: Record<string, unknown>; unanswered: boolean }>>({});
  // สมัครสมาชิกเป็นงานนาน ๆ ครั้ง จึงยอมให้เป็นกล่องเต็มจอ + numpad ได้
  // (ต่างจากการค้นที่เกิดทุกบิล ซึ่งอยู่ในแผงชำระเงินเลย)
  const [enrollOpen, setEnrollOpen] = useState(false);
  const [enrollStep, setEnrollStep] = useState<"phone" | "name">("phone");
  const [enrollPhone, setEnrollPhone] = useState("");
  const [enrollName, setEnrollName] = useState("");
  const [splitMode, setSplitMode] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [searchResults, setSearchResults] = useState<SearchItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [variantSelection, setVariantSelection] = useState<VariantSelectionPrompt | null>(null);
  // ---- รับสินค้าเข้าโดย Scanner (9.6) ----
  const [receivableOrders, setReceivableOrders] = useState<PosPurchaseHeader[]>([]);
  const [stockOrder, setStockOrder] = useState<PosPurchaseDetail | null>(null);
  const [stockDraft, setStockDraft] = useState<StockReceiveDraft>({});
  const stockDraftRef = useRef<StockReceiveDraft>({});
  const [stockScanCode, setStockScanCode] = useState("");
  const [stockLoading, setStockLoading] = useState(false);
  const [stockReadFailed, setStockReadFailed] = useState(false);
  const [stockReceiving, setStockReceiving] = useState(false);
  const [stockReceiveUncertain, setStockReceiveUncertain] = useState(false);
  const stockReceiveInFlight = useRef(false);
  const stockReadVersion = useRef(0);
  const [stockReceiverId, setStockReceiverId] = useState("");
  const [stockReceiverPin, setStockReceiverPin] = useState("");
  const stockReceiveRequestRef = useRef<{ signature: string; key: string } | null>(null);
  const stockPendingStorageKey = deviceStorageNamespace ? `bms.pos.pendingPurchase:${deviceStorageNamespace}` : "";
  const stockPendingRestored = useRef("");
  const [recentSalesQuery, setRecentSalesQuery] = useState("");
  const [recentReceipts, setRecentReceipts] = useState<Receipt[]>([]);
  const [returnReceiptFilter, setReturnReceiptFilter] = useState<ReturnReceiptFilter>("all");
  // เปิดฟอร์มคืนได้ทีละบิล — หน้าร้านทำทีละใบอยู่แล้ว และการกางทุกใบพร้อมกัน
  // ทำให้เลื่อนหาบิลที่ต้องการไม่เจอ
  const [returnPanelOrderId, setReturnPanelOrderId] = useState<string | null>(null);
  const [returnDrafts, setReturnDrafts] = useState<Record<string, ReturnDraft>>({});
  const [returnNotes, setReturnNotes] = useState<Record<string, string>>({});
  const [returnReasonCodes, setReturnReasonCodes] = useState<Record<string, string>>({});
  // บิลจ่ายผสมต้องให้คนคืนเลือกช่องทางแรกเอง — ห้ามกลับไปอาศัยลำดับ UUID ของ payment
  const [preferredRefundMethods, setPreferredRefundMethods] = useState<Record<string, string>>({});
  const [approvalUserId, setApprovalUserId] = useState("");
  const [approvalPin, setApprovalPin] = useState("");
  const [settlementRefs, setSettlementRefs] = useState<Record<string, string>>({});
  const [hasPendingSale, setHasPendingSale] = useState(false);
  const [hasPendingDepositSale, setHasPendingDepositSale] = useState(false);
  // pending = คืนเงินจริงที่ยังไม่ยืนยัน ซึ่งบล็อกการปิดกะ — แท็บกะต้องบอกให้เห็น
  const [shiftReturnSummary, setShiftReturnSummary] = useState<{
    count: number; total: number; pendingCount: number; pendingTotal: number;
  }>({ count: 0, total: 0, pendingCount: 0, pendingTotal: 0 });
  const scanRef = useRef<PosProductSearchInputHandle>(null);
  const stockScanRef = useRef<HTMLInputElement>(null);
  const stockDraftUnits = stockOrder?.items.reduce(
    (sum, line) => sum + (stockDraft[stockLineKey(line.sku, line.size)]?.qty ?? 0),
    0
  ) ?? 0;
  const hasPendingOrderWrite = hasPendingSale || hasPendingDepositSale;
  const pendingRefundTasks = useMemo(() => recentReceipts.flatMap((row) => {
    const refundSummary = getReceiptRefundSummary(row);
    return (row.refunds ?? [])
      .filter((refund) => refund.status === "PENDING")
      .map((refund) => ({
        row,
        refund,
        refundSummary,
      }));
  }), [recentReceipts]);
  const visibleRecentReceipts = useMemo(() => (
    returnReceiptFilter === "pending"
      ? recentReceipts.filter((row) => (row.refunds ?? []).some((refund) => refund.status === "PENDING"))
      : recentReceipts
  ), [recentReceipts, returnReceiptFilter]);
  const missingPendingTaskCount = Math.max(0, shiftReturnSummary.pendingCount - pendingRefundTasks.length);
  /**
   * หน้าต่างซ้อนที่ต้อง "พักการสแกน" — เดิมเขียนไว้สองที่ (ป้ายบอกสถานะกับตัว
   * dispatchScan) แล้วไม่ตรงกัน ป้ายจึงบอกว่ายังสแกนได้ในจังหวะที่ตัวจริงปฏิเสธ
   * รวมเป็นค่าเดียวเพื่อไม่ให้เพิ่มหน้าต่างใหม่แล้วลืมแก้ที่ใดที่หนึ่ง
   *
   * กล้องไม่อยู่ในนี้เพราะมันบล็อกเฉพาะการยิงจากเครื่องสแกน (source hid) ไม่ใช่
   * ทุกทาง — ตัวกล้องเองก็ป้อนโค้ดเข้ามาทางนี้
   */
  const blockingOverlayOpen = receiptModalOpen || enrollOpen || parkOpen || imagePreview !== null || modifierHit !== null;
  const currentScanContext = resolveScanContext({
    tab,
    lookupMode,
    blindReturnOpen: blindOpen,
    hasPendingSale: hasPendingOrderWrite,
    busy: busy || stockReceiving,
    blockingOverlayOpen,
  });

  function replaceStockDraft(next: StockReceiveDraft) {
    stockDraftRef.current = next;
    setStockDraft(next);
  }

  useEffect(() => {
    // จับคู่ผ่านลิงก์ได้: /pos?t=<token>
    // หน้าแอดมินให้ลิงก์เต็มไปเลย เพราะการก๊อป token เปล่า ๆ แล้วเอาไปวางในช่อง URL
    // เป็นสิ่งที่เกิดขึ้นจริง (เจอมาแล้ว) — วางลิงก์ในช่อง URL แล้วต้องทำงานเลย
    let disposed = false;
    const initialize = async () => {
      setDesktopClient(hasDesktopPosBridge());
      const url = new URL(window.location.href);
      setBoardGameCheckoutId((url.searchParams.get("boardGameBillingGroupId") ?? "").trim());
      const fromUrl = (url.searchParams.get("t") ?? url.searchParams.get("token") ?? "").trim();
      const browserPairingLink = fromUrl && !hasDesktopPosBridge();
      if (browserPairingLink) {
        writeBrowserPosDeviceToken(fromUrl);
        // ล้าง token ออกจาก URL ทันที — ไม่ให้ค้างใน history/แถบที่อยู่ให้ใครเห็น
        url.searchParams.delete("t");
        url.searchParams.delete("token");
        window.history.replaceState({}, "", url.pathname + url.search);
      }
      const nextToken = browserPairingLink
        ? fromUrl
        : initialToken || await readPosDeviceToken();
      const nextNamespace = nextToken ? await posDeviceStorageNamespace(nextToken) : "";
      if (!disposed) {
        setToken(nextToken);
        setDeviceStorageNamespace(nextNamespace);
      }
      try {
        const savedReceipt = window.localStorage.getItem(LAST_RECEIPT_KEY);
        if (!disposed && savedReceipt) setReceipt(JSON.parse(savedReceipt) as Receipt);
      } catch {}
    };
    void initialize();
    return () => { disposed = true; };
  }, [initialToken]);

  useEffect(() => {
    if (!session?.shift) return;
    try {
      const saved = JSON.parse(window.localStorage.getItem(PENDING_SALE_KEY) ?? "null");
      // A bill from an earlier shift is restored too: only the lookup can tell whether it was sold.
      if (!saved?.body || !Array.isArray(saved.payments)) return;
      const snapshot = parseParkedCartSnapshot(saved.cart);
      setCart(snapshot.lines);
      setPayments(saved.payments);
      setMember(snapshot.member ?? null);
      setPointsToRedeem(snapshot.pointsToRedeem ?? "");
      setCouponCode(snapshot.couponCode ?? "");
      setCouponOpen(Boolean(snapshot.couponCode?.trim()));
      setExtraLines(snapshot.extraLines ?? []);
      setOpenItems(snapshot.openItems ?? []);
      if (typeof saved.body.boardGameBillingGroupId === "string") {
        setBoardGameCheckoutId(saved.body.boardGameBillingGroupId);
      }
      setPharmacyReviewLink(saved.pharmacyReviewLink ?? (
        snapshot.pharmacyReview?.assessmentId && snapshot.pharmacyReview.caseCode
          ? {
              assessmentId: snapshot.pharmacyReview.assessmentId,
              caseCode: snapshot.pharmacyReview.caseCode,
              status: saved.body.pharmacyApprovedAssessmentId ? "APPROVED" : null,
              requiresSafetyCheck: snapshot.pharmacyReview.requiresSafetyCheck,
            }
          : null
      ));
      setMemberPreview(null);
      setMemberPreviewAppliedKey(null);
      setHasPendingSale(true);
      setNotice({ type: "error", text: posText("พบบิลที่ผลลัพธ์ยังไม่แน่ชัดจากครั้งก่อน — กดชำระเงินอีกครั้งเพื่อเช็ค/ทำรายการต่อด้วยคีย์เดิม") });
    } catch {}
  }, [session?.shift?.id]);

  useEffect(() => {
    if (!session?.shift) return;
    try {
      const saved = JSON.parse(window.localStorage.getItem(PENDING_DEPOSIT_SALE_KEY) ?? "null");
      if (!saved?.body) return;
      const snapshot = parseParkedCartSnapshot(saved.cart);
      setCart(snapshot.lines);
      setMember(snapshot.member ?? null);
      setPointsToRedeem(snapshot.pointsToRedeem ?? "");
      setCouponCode(snapshot.couponCode ?? "");
      setCouponOpen(Boolean(snapshot.couponCode?.trim()));
      setExtraLines(snapshot.extraLines ?? []);
      setOpenItems(snapshot.openItems ?? []);
      setPharmacyReviewLink(saved.pharmacyReviewLink ?? (
        snapshot.pharmacyReview?.assessmentId && snapshot.pharmacyReview.caseCode
          ? {
              assessmentId: snapshot.pharmacyReview.assessmentId,
              caseCode: snapshot.pharmacyReview.caseCode,
              status: saved.body.pharmacyApprovedAssessmentId ? "APPROVED" : null,
              requiresSafetyCheck: snapshot.pharmacyReview.requiresSafetyCheck,
            }
          : null
      ));
      setMemberPreview(null);
      setMemberPreviewAppliedKey(null);
      setDepositAmount(String(saved.body.payments?.[0]?.amount ?? ""));
      setDepositMethod(String(saved.body.payments?.[0]?.method ?? "CASH"));
      setCartDepositAmount(String(saved.body.payments?.[0]?.amount ?? ""));
      setCartDepositMethod(String(saved.body.payments?.[0]?.method ?? "CASH"));
      setHasPendingDepositSale(true);
      setTab("deposits");
      setNotice({
        type: "error",
        text: posText("ยังยืนยันผลบิลมัดจำครั้งก่อนไม่ได้ — ตรวจบิลล่าสุดก่อน หากไม่พบจึงกด “สร้างบิล + รับมัดจำ” อีกครั้ง ระบบจะใช้คำขอเดิม"),
      });
    } catch {}
  }, [session?.shift?.id]);

  const authHeaders = useMemo(() => ({ "x-pos-device-token": token }), [token]);

  useEffect(() => {
    if (!token || !session?.location?.id || !boardGameCheckoutId) {
      setBoardGameCheckout(null);
      return;
    }
    let cancelled = false;
    setBoardGameCheckoutLoading(true);
    void fetch(`/api/pos/board-game/session?id=${encodeURIComponent(boardGameCheckoutId)}`, {
      headers: authHeaders,
      cache: "no-store",
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data?.error ?? `HTTP ${res.status}`);
        if (!cancelled) {
          setBoardGameCheckout(data.checkout as BoardGameCheckout);
          setNotice(null);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setBoardGameCheckout(null);
          setNotice({ type: "error", text: posText("เปิดบิลเวลาเล่นไม่สำเร็จ: {v0}", { v0: String(error?.message ?? error) }) });
        }
      })
      .finally(() => {
        if (!cancelled) setBoardGameCheckoutLoading(false);
      });
    return () => { cancelled = true; };
  }, [authHeaders, boardGameCheckoutId, session?.location?.id, token]);

  function clearBoardGameCheckout() {
    setBoardGameCheckoutId("");
    setBoardGameCheckout(null);
    const url = new URL(window.location.href);
    url.searchParams.delete("boardGameBillingGroupId");
    window.history.replaceState({}, "", url.pathname + url.search);
  }

  async function postPosPurchase(payload: Record<string, unknown>) {
    const res = await fetch("/api/pos/purchase", {
      method: "POST",
      headers: { ...authHeaders, "content-type": "application/json" },
      cache: "no-store",
      body: JSON.stringify({ ...payload, cashierUserId: stockReceiverId, pin: stockReceiverPin }),
      signal: AbortSignal.timeout(20_000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const statusMessages: Record<string, string> = {
        INVALID_INPUT: posText("ข้อมูลรับสินค้าไม่ถูกต้อง ตรวจจำนวน เลขล็อต และวันหมดอายุ"),
        EMPTY: posText("ยังไม่ได้ระบุสินค้าที่จะรับ"),
        PO_NOT_FOUND: posText("ไม่พบใบสั่งซื้อนี้ กรุณาโหลดรายการใหม่"),
        LOCATION_NOT_FOUND: posText("ไม่พบสาขาของเครื่องนี้ กรุณาตรวจสอบการตั้งค่าเครื่อง"),
        INVALID_STATE: posText("ใบสั่งซื้อนี้รับสินค้าเพิ่มไม่ได้แล้ว กรุณาโหลดรายการใหม่"),
        LINE_NOT_FOUND: posText("ไม่พบสินค้ารายการนี้ในใบสั่งซื้อ กรุณาโหลดรายการใหม่"),
        OVER_RECEIVE: posText("จำนวนรับมากกว่าที่ค้างในใบสั่งซื้อ กรุณาตรวจจำนวนอีกครั้ง"),
        IDEMPOTENCY_CONFLICT: posText("คำขอเดิมมีข้อมูลเปลี่ยนไป กรุณาตรวจรายการรับล่าสุดก่อนทำใหม่"),
      };
      const lotMessages: Record<string, string> = {
        LOT_REQUIRED: posText("ต้องกรอกเลขล็อตก่อนรับสินค้า"),
        EXPIRY_REQUIRED: posText("ต้องกรอกวันหมดอายุก่อนรับสินค้า"),
        LOT_REVIEW_REQUIRED: posText("ยอดล็อตหรือวันหมดอายุขัดกับสต็อกสาขานี้ กรุณาตรวจล็อตก่อนรับ"),
      };
      const lotMessage = lotMessages[data?.reasonCode];
      const item = data?.sku && data?.size ? `${data.sku}/${data.size}: ` : "";
      throw Object.assign(new Error(lotMessage ? `${item}${lotMessage}` : data?.error ?? statusMessages[data?.status] ?? posText("เซิร์ฟเวอร์ตอบกลับ HTTP {v0}", { v0: res.status })), {
        decided: [400, 401, 403, 404, 409].includes(res.status) && !!(data?.status || data?.error),
        business: !!statusMessages[data?.status],
      });
    }
    if (payload.action === "receive" && data?.status !== "RECEIVED" && data?.status !== "PARTIAL") {
      throw new Error(posText("เซิร์ฟเวอร์ตอบสถานะรับสินค้าไม่ถูกต้อง กรุณาตรวจรายการล่าสุดก่อนทำใหม่"));
    }
    return data;
  }

  async function loadReceivableOrders(preferPoId?: string | null) {
    if (stockReceiveRequestRef.current) return false;
    if (!token || !stockReceiverId || !stockReceiverPin) {
      setNotice({ type: "error", text: posText("เลือกพนักงานและใส่ PIN ก่อนโหลดใบสั่งซื้อ") });
      return false;
    }
    const version = ++stockReadVersion.current;
    setStockLoading(true);
    try {
      const data = await postPosPurchase({ action: "list" });
      if (version !== stockReadVersion.current) return false;
      if (!Array.isArray(data?.orders)) throw new Error(posText("เซิร์ฟเวอร์ส่งรายการใบสั่งซื้อไม่ครบ กรุณาลองใหม่"));
      setStockReadFailed(false);
      const rows = Array.isArray(data?.orders) ? data.orders as PosPurchaseHeader[] : [];
      setReceivableOrders(rows);
      const target = preferPoId && rows.some((row) => row.id === preferPoId)
        ? preferPoId
        : stockOrder && rows.some((row) => row.id === stockOrder.id)
          ? stockOrder.id
          : null;
      if (target) return await loadStockOrder(target, false);
      else if (stockOrder && !rows.some((row) => row.id === stockOrder.id)) {
        setStockOrder(null);
        replaceStockDraft({});
      }
      return true;
    } catch (e: any) {
      if (version !== stockReadVersion.current) return false;
      setNotice({ type: "error", text: posText("โหลดใบสั่งซื้อไม่สำเร็จ: {v0}", { v0: String(e?.message ?? e) }) });
      setStockReadFailed(true);
      return false;
    } finally {
      if (version === stockReadVersion.current) setStockLoading(false);
    }
  }

  async function loadStockOrder(poId: string, clearDraft = true) {
    if (stockReceiveRequestRef.current) return false;
    const version = ++stockReadVersion.current;
    if (!poId) {
      setStockOrder(null);
      replaceStockDraft({});
      setStockLoading(false);
      return true;
    }
    setStockLoading(true);
    try {
      const data = await postPosPurchase({ action: "detail", poId });
      if (version !== stockReadVersion.current) return false;
      if (!data?.order || data.order.id !== poId || !Array.isArray(data.order.items)) throw new Error(posText("เซิร์ฟเวอร์ส่งรายละเอียดใบสั่งซื้อไม่ครบ"));
      setStockReadFailed(false);
      setStockOrder(data.order as PosPurchaseDetail);
      if (clearDraft) {
        replaceStockDraft({});
        stockReceiveRequestRef.current = null;
      }
      if (clearDraft) setNotice(null);
      return true;
    } catch (e: any) {
      if (version !== stockReadVersion.current) return false;
      setNotice({ type: "error", text: posText("เปิดใบสั่งซื้อไม่สำเร็จ: {v0}", { v0: String(e?.message ?? e) }) });
      setStockReadFailed(true);
      return false;
    } finally {
      if (version === stockReadVersion.current) setStockLoading(false);
    }
  }

  const loadSession = useCallback(async () => {
    if (!token) {
      setLoadingSession(false);
      return;
    }
    setLoadingSession(true);
    try {
      let res = await fetch("/api/pos/session", { headers: authHeaders, cache: "no-store",
        signal: AbortSignal.timeout(8_000) });
      // 401 ครั้งเดียวยังไม่ตัดสินว่า token ตาย — ลองซ้ำก่อน เพราะการไล่คนหน้าร้าน
      // ไปจับคู่ใหม่ทั้งที่ token ยังดีอยู่ แพงกว่าการยิงซ้ำหนึ่งครั้งมาก
      if (res.status === 401) {
        await new Promise((r) => setTimeout(r, 400));
        res = await fetch("/api/pos/session", { headers: authHeaders, cache: "no-store",
          signal: AbortSignal.timeout(8_000) });
      }
      if (!res.ok) {
        setSessionError(describePosConnectionFailure({ httpStatus: res.status }, false, posText).message);
        setTokenRejected(res.status === 401);
        setSession(null);
        return;
      }
      const data = await res.json().catch(() => null) as Session | null;
      if (!data?.device?.id || !Array.isArray(data.cashiers) || !Array.isArray(data.approvers)
        || !data.vat || typeof data.vat !== "object") {
        setSessionError(describePosConnectionFailure({ code: "INVALID_RESPONSE", httpStatus: 200 }, false, posText).message);
        setSession(null);
        return;
      }
      // ร้านอาหารเริ่มที่ shell /pos/restaurant ซึ่งฝัง workspace นี้ไว้ใน “งานอื่น” แล้ว
      // `?surface=retail` คงไว้เป็น deep-link รุ่นเก่า/ทางกู้ฉุกเฉินเท่านั้น ไม่ใช่ navigation
      // ปกติ เพราะการสลับ shell ทำให้ identity ของร้านและบริบทผู้ปฏิบัติงานขาดตอน
      if (!embedded && data.businessArchetype === "restaurant"
          && new URLSearchParams(window.location.search).get("surface") !== "retail") {
        window.location.replace("/pos/restaurant");
        return;
      }
      setSession(data);
      setShiftReturnSummary({
        count: Number(data.shiftReturnSummary?.returnCount ?? 0),
        total: Number(data.shiftReturnSummary?.returnTotal ?? 0),
        pendingCount: Number(data.shiftReturnSummary?.pendingCount ?? 0),
        pendingTotal: Number(data.shiftReturnSummary?.pendingTotal ?? 0),
      });
      setSessionError("");
      setTokenRejected(false);
      setCashierId((cur) => cur || data.cashiers.find((c) => c.hasPin)?.id || "");
    } catch (e: any) {
      // เน็ตหลุด ≠ token ผิด — อย่าไล่ให้ไปจับคู่ใหม่ทั้งที่แค่เน็ตสะดุด
      setSessionError(describePosConnectionFailure(e, false, posText).message);
      setSession(null);
    } finally {
      setLoadingSession(false);
    }
  }, [token, authHeaders, embedded, posText]);

  async function unpair() {
    if (embedded && onUnpair) {
      await onUnpair();
      return;
    }
    // Preserve the cashier and draft unless the browser/native store confirms removal.
    let namespace = deviceStorageNamespace;
    try {
      if (!namespace && token) namespace = await posDeviceStorageNamespace(token);
      await clearPosDeviceToken(() => {
        if (namespace) {
          try {
            window.localStorage.removeItem(LOCAL_TAB_KEY_PREFIX + namespace);
            window.localStorage.removeItem(LOCAL_CART_DRAFT_KEY_PREFIX + namespace);
          } catch { /* Credential removal succeeded even if optional draft cleanup is unavailable. */ }
        }
        setToken("");
        setDeviceStorageNamespace("");
        setTokenInput("");
        setSession(null);
        setTokenRejected(false);
        setSessionError("");
      });
    } catch (error: any) {
      setNotice({ type: "error", text: error?.message || posText("เลิกจับคู่เครื่องไม่สำเร็จ กรุณาลองใหม่") });
      return;
    }
  }

  useEffect(() => {
    void loadSession();
  }, [loadSession]);

  // ครั้งเดียวหลัง mount: ต้องลองคืนดราฟต์เก่าก่อน แล้วสองเอฟเฟกต์ข้างล่างถึงจะเริ่ม
  // เขียนทับได้ — สลับลำดับกัน (เขียนทับก่อนอ่าน) ดราฟต์เก่าจะถูกเขียนทับ/ลบทิ้งไป
  // ตั้งแต่ก่อนที่ effect คืนค่าจะได้อ่านมันด้วยซ้ำ (ตะกร้า/แท็บว่างตอน mount = true
  // เสมอ พอเขียนทับด้วยค่าว่างนั้นก็เท่ากับลบดราฟต์ทิ้งไปเลยโดยไม่มีใครทันอ่าน)
  const localDraftRestoredRef = useRef(false);

  // จำแท็บที่เลือกอยู่ไว้ข้ามการรีเฟรช — ไม่มีข้อมูลอ่อนไหว คืนค่าได้ตรง ๆ ไม่ต้องคิดอะไรต่อ
  useEffect(() => {
    if (!deviceStorageNamespace || !localDraftRestoredRef.current) return;
    window.localStorage.setItem(LOCAL_TAB_KEY_PREFIX + deviceStorageNamespace, tab);
  }, [tab, deviceStorageNamespace]);

  // จำตะกร้าที่กำลังขายไว้ข้ามการรีเฟรช/แท็บถูกดีดจาก memory — ปลอดภัยเพราะ
  // createOrder คิดราคาจาก catalog ปัจจุบันเสมอตอนกดจ่ายจริง (สูตรเดียวกับพักบิล)
  // ล้างทิ้งทันทีที่ตะกร้าว่าง ไม่ว่าจะว่างเพราะขายจบ/ล้าง/พักบิล/ยกเลิก — กันดราฟต์
  // ค้างเกินอายุของบิลที่จบไปแล้ว โดยไม่ต้องไปตามแก้ทุกจุดที่ setCart([]) เก็บอยู่
  useEffect(() => {
    if (!deviceStorageNamespace || !localDraftRestoredRef.current) return;
    const key = LOCAL_CART_DRAFT_KEY_PREFIX + deviceStorageNamespace;
    if (cart.length === 0 && openItems.length === 0) {
      window.localStorage.removeItem(key);
      return;
    }
    const snapshot: ParkedCartSnapshot & { savedAt: number; shiftId: string | null } = {
      ...buildParkedCartSnapshot(),
      // ไม่พ่วงการอนุมัติเภสัชกรไปด้วย — ดราฟต์นี้คืนค่าแบบเงียบ ๆ ตอน mount โดยไม่มีใคร
      // มายืนยันว่า "ใช่ ฉันสานต่ออันนี้จริง" ต่างจากพักบิลที่ user กดเลือกเองชัดเจน
      // การอนุมัติที่ผูกกับ fingerprint ตะกร้าเดิมจึงต้องให้ขอใหม่เสมอถ้าตะกร้าเปลี่ยนมือ
      pharmacyReview: null,
      savedAt: Date.now(),
      shiftId: session?.shift?.id ?? null,
    };
    window.localStorage.setItem(key, JSON.stringify(snapshot));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cart, member, pointsToRedeem, couponCode, extraLines, openItems, deviceStorageNamespace, session?.shift?.id]);

  useEffect(() => {
    if (!deviceStorageNamespace) return;
    setPickupQueueEnabled(readPickupQueueEnabled(deviceStorageNamespace));
  }, [deviceStorageNamespace]);

  // คืนตะกร้า+แท็บที่ค้างไว้ — ครั้งเดียวหลัง session โหลดเสร็จ ไม่ใช่ทุกครั้งที่ตะกร้าว่าง
  // (ไม่งั้นเคลียร์ตะกร้าเองก็จะโดนดึงดราฟต์เก่ากลับมาซ้ำ)
  useEffect(() => {
    if (!deviceStorageNamespace || !session || localDraftRestoredRef.current) return;
    localDraftRestoredRef.current = true;

    // Desktop renderer ใหม่ส่งงานเฉพาะทางเข้าหน้าเดิมด้วย query นี้ จึงต้องให้ URL ที่ผู้ใช้
    // เพิ่งกดชนะค่าแท็บที่จำไว้ ไม่เช่นนั้นกด "คืน" แล้วอาจกลับไปแท็บ "ขาย" จากครั้งก่อน.
    const requestedTab = embedded
      ? initialTab
      : new URLSearchParams(window.location.search).get("tab");
    const savedTab = window.localStorage.getItem(LOCAL_TAB_KEY_PREFIX + deviceStorageNamespace);
    if (requestedTab && POS_TABS(posText).some((item) => item.key === requestedTab)) {
      setTab(requestedTab as PosTab);
    } else if (savedTab && POS_TABS(posText).some((item) => item.key === savedTab)) {
      setTab(savedTab as PosTab);
    }

    if (cart.length > 0) return; // มีตะกร้าอยู่แล้ว (ไม่ควรเกิดตอน mount แต่กันไว้)
    const raw = window.localStorage.getItem(LOCAL_CART_DRAFT_KEY_PREFIX + deviceStorageNamespace);
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as { savedAt?: number; shiftId?: string | null } & Record<string, unknown>;
      const savedAt = Number(parsed.savedAt ?? 0);
      const isFresh = savedAt > 0 && Date.now() - savedAt <= LOCAL_CART_DRAFT_MAX_AGE_MS;
      // กะไม่ตรงกับตอนบันทึกไว้ (กะก่อนหน้าปิดไปแล้ว/ยังไม่เปิดกะ) = ไม่คืนให้
      // กันตะกร้าของกะก่อนข้ามมาให้แคชเชียร์กะถัดไปเจอโดยไม่รู้ที่มา
      const shiftMatches = (parsed.shiftId ?? null) === (session?.shift?.id ?? null);
      if (!isFresh || !shiftMatches) {
        window.localStorage.removeItem(LOCAL_CART_DRAFT_KEY_PREFIX + deviceStorageNamespace);
        return;
      }
      const snapshot = parseParkedCartSnapshot(parsed);
      if (snapshot.lines.length === 0 && !snapshot.openItems?.length) return;
      restoreBillFromSnapshot({ ...snapshot, pharmacyReview: null });
      setNotice({ type: "ok", text: posText("กู้ตะกร้าที่ค้างไว้ก่อนหน้าคืนแล้ว — ตรวจรายการก่อนกดจ่ายอีกครั้ง") });
    } catch {
      window.localStorage.removeItem(LOCAL_CART_DRAFT_KEY_PREFIX + deviceStorageNamespace);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deviceStorageNamespace, embedded, initialTab, session]);

  useEffect(() => {
    if (!session || !stockPendingStorageKey || stockPendingRestored.current === stockPendingStorageKey) return;
    stockPendingRestored.current = stockPendingStorageKey;
    try {
      const saved = JSON.parse(window.localStorage.getItem(stockPendingStorageKey) ?? "null");
      if (!saved) return;
      if (!saved.order?.id || !Array.isArray(saved.order.items) || !saved.draft ||
          typeof saved.receiverId !== "string" || typeof saved.request?.key !== "string" ||
          typeof saved.request?.signature !== "string") throw new Error("invalid pending receipt");
      stockReadVersion.current++;
      stockReceiveRequestRef.current = saved.request;
      setStockOrder(saved.order);
      replaceStockDraft(saved.draft);
      setStockReceiverId(saved.receiverId);
      setStockReceiveUncertain(true);
      setTab("stock");
      setNotice({ type: "error", text: posText("มีรายการรับสินค้าที่ยังไม่ทราบผล ใส่ PIN ผู้รับสินค้าแล้วกดตรวจรายการเดิมอีกครั้ง") });
    } catch {
      setStockReadFailed(true);
      setNotice({ type: "error", text: posText("อ่านรายการรับสินค้าที่ค้างไว้ไม่ได้ กรุณาตรวจประวัติรับสินค้าก่อนเริ่มใหม่") });
    }
  }, [session, stockPendingStorageKey]);

  useEffect(() => {
    if (!token) return;
    void loadRecentReceipts();
  }, [token, session?.device.id]);

  const anyCashierHasPin = (session?.cashiers ?? []).some((c) => c.hasPin);
  // ขายได้ก็ต่อเมื่อครบทั้ง 4: เชื่อมต่อได้ / มีคนตั้ง PIN / เลือกคน+ใส่ PIN / เปิดกะแล้ว
  const canSell = Boolean(session?.shift && cashierId && pin && anyCashierHasPin);

  /**
   * ราคาส่งตามจำนวน (8.1)
   *
   * ขั้นราคาคงที่ดูจำนวน SKU+ไซซ์ ส่วนขั้นเปอร์เซ็นต์ดูจำนวนรวม SKU — ต้องตรงกับที่
   * createOrder คิด ไม่งั้นยอดที่ส่งไปไม่ตรงกับที่ server คิด → PAYMENT_MISMATCH
   * แล้วบิลถูกยกเลิกทิ้งทั้งใบ · ทั้งสองฝั่งเรียก unitPriceForQty ตัวเดียวกัน
   *
   * บรรทัด pack ที่มี packCode แยกจาก BASE ไม่ถูกแตะ เหมือนฝั่ง server
   */
  const tierPriceByKey = useMemo(() => {
    const basePriceByVariant = new Map<string, number>();
    const tiersBySku = new Map<string, NonNullable<ScanHit["priceTiers"]>>();
    for (const line of cart) {
      basePriceByVariant.set(variantPricingKey(line.sku, line.size), line.basePrice);
      tiersBySku.set(line.sku, line.priceTiers ?? []);
    }

    const priced = priceLinesByQty(
      cart.map((line) => ({
        key: line.key,
        sku: line.sku,
        size: line.size,
        qty: line.packQty * line.baseQty,
        packUnitPrice: isFixedPricePack(line.packCode) ? line.packPrice : null,
      })),
      basePriceByVariant,
      tiersBySku
    );
    const out = new Map<string, number>();
    for (let index = 0; index < cart.length; index += 1) {
      const line = cart[index];
      if (isFixedPricePack(line.packCode) || !line.priceTiers?.length) continue;
      const unit = priced[index].unitPrice;
      const comparisonPrice = line.scaleBarcode ? line.basePrice : line.packPrice;
      if (unit !== comparisonPrice) out.set(line.key, unit);
    }
    return out;
  }, [cart]);

  /** ค่าบริการที่กรอกครบแล้วเท่านั้น — แถวที่ยังกรอกไม่เสร็จต้องไม่ขยับยอด */
  const extraTotal = useMemo(
    () => extraLines.reduce((sum, x) => {
      const amount = Number(x.unitAmount);
      return sum + (x.label.trim() && Number.isFinite(amount) && amount > 0 ? amount : 0);
    }, 0),
    [extraLines]
  );
  const openItemTotal = useMemo(() => Math.round(openItems.reduce((sum, item) => {
    const qty = Number(item.qty), price = Number(item.unitAmount);
    return sum + (item.label.trim() && Number.isInteger(qty) && qty > 0
      && Number.isFinite(price) && price > 0 ? qty * price : 0);
  }, 0) * 100) / 100, [openItems]);

  /**
   * โปรโมชัน (8.7) — คิดต่อ SKU+ไซซ์จากจำนวนรวมทั้งตะกร้า
   * บรรทัดที่ขายเป็น pack ไม่เข้าโปร เหมือนฝั่ง server
   */
  const promoBySku = useMemo(() => {
    const qtyByVariant = new Map<string, number>();
    const promoOf = new Map<string, NonNullable<CartLine["promotion"]>>();
    const priceOf = new Map<string, number>();
    for (const line of cart) {
      if (isFixedPricePack(line.packCode) || !line.promotion || line.promotion.kind === "BUY_A_GET_B" || !promotionForVariant(line.promotion,line.size)) continue;
      const key = variantPricingKey(line.sku, line.size);
      const baseQuantity = line.packQty * line.baseQty;
      qtyByVariant.set(key, (qtyByVariant.get(key) ?? 0) + baseQuantity);
      promoOf.set(key, line.promotion);
      priceOf.set(key, line.basePrice);
    }
    const out = new Map<string, { amount: number; freeQty: number; saved: number }>();
    for (const [key, promo] of promoOf) {
      out.set(key, applyPromotion(priceOf.get(key) ?? 0, qtyByVariant.get(key) ?? 0, promo));
    }
    const rules = cart.flatMap((l) => l.promotion?.kind === "BUY_A_GET_B" ? [l.promotion] : []);
    const giftLines = cart.map((l) => ({ sku: l.sku, size: l.size, qty: l.packQty * l.baseQty,
      unitPrice: l.basePrice, eligible: !isFixedPricePack(l.packCode) && !l.modifierCodes?.length }));
    const gifts = crossSkuGiftPricing(giftLines, rules);
    const giftKeys = new Set(rules.flatMap((r) => [variantPricingKey(r.buySku, r.buySize), variantPricingKey(r.giftSku, r.giftSize)]));
    for (const key of giftKeys) {
      let full = 0; let saved = 0; let freeQty = 0;
      giftLines.forEach((l, i) => {
        if (!l.eligible || variantPricingKey(l.sku, l.size) !== key) return;
        full += l.qty * l.unitPrice; saved += gifts.discounts[i];
        freeQty += gifts.freeQuantities[i];
      });
      out.set(key, { amount: Math.round((full - saved) * 100) / 100, freeQty, saved });
    }
    return out;
  }, [cart]);

  const total = useMemo(() => {
    const chargedPromo = new Set<string>();
    let sum = 0;
    for (const line of cart) {
      const key = variantPricingKey(line.sku, line.size);
      const promo = isFixedPricePack(line.packCode) ? null : promoBySku.get(key);
      const charge = cartLineCharge(line, tierPriceByKey.get(line.key));
      if (promo) {
        if (!chargedPromo.has(key)) { chargedPromo.add(key); sum += promo.amount; }
        // โปรคิดยอดสินค้าครั้งเดียวต่อ SKU+ไซซ์ แต่ตัวเลือกเป็นของ "บรรทัด" ไม่ใช่ของกลุ่ม
        // และ createOrderInTx บวก modifierTotal ทุกบรรทัดไม่ว่าจะเข้าโปรหรือไม่
        sum += charge.modifierAmount;
        continue;
      }
      sum += charge.amount;
    }
    return Math.round(sum * 100) / 100;
  }, [cart, tierPriceByKey, promoBySku]);
  const itemCount = useMemo(() => cart.reduce((sum, l) => sum + l.packQty, 0)
    + openItems.reduce((sum, item) => sum + (Number.isInteger(Number(item.qty)) ? Number(item.qty) : 0), 0), [cart, openItems]);

  // ---- สมาชิก + แต้ม (7.96) ----------------------------------------
  // ส่วนลดทุกชั้นคิดที่ server เท่านั้น (/api/pos/member/preview) จอแค่แสดงผล
  // ถ้าจอคิดเองแล้วต่างจาก server แม้สตางค์เดียว บิลจะโดน PAYMENT_MISMATCH
  // แล้วถูกยกเลิกทิ้งทั้งใบ
  const discountTotal = memberPreview?.totalDiscount ?? 0;
  const redeemPointsPerUnit = memberPreview?.redeemPointsPerUnit ?? 100;
  const maxRedeemPoints = member
    ? maxWholeRedeemPoints(member.pointsUsable, redeemPointsPerUnit)
    : 0;
  /** ส่วนลดทุกชนิดใช้ฐานสินค้าเท่านั้น ค่าถุง/ค่าบริการบวกหลังหักส่วนลด */
  const netTotal = Math.round(Math.max(0, total - discountTotal) * 100) / 100;
  const fallbackPayableBeforeRounding = Math.round(
    (netTotal + extraTotal + openItemTotal + (boardGameCheckout?.totalDue ?? 0)) * 100
  ) / 100;
  const payableBeforeRounding = boardGameCheckout && memberPreview?.status === "READY"
    && memberPreview.amountDue != null
    ? Math.round(Number(memberPreview.amountDue) * 100) / 100
    : fallbackPayableBeforeRounding;
  const memberPreviewRequestBody = {
    customerId: member?.customerId ?? null,
    subtotal: total,
    pointsToRedeem: Number(pointsToRedeem) || 0,
    couponCode: couponCode.trim().toUpperCase() || null,
    manualDiscount: approvedDiscount?.amount ?? 0,
    boardGameBillingGroupId: boardGameCheckout?.id ?? null,
    lines: cart.map((line) => ({
      sku: line.sku,
      size: line.size,
      packQty: line.packQty,
      packCode: line.packCode,
      scaleBarcode: line.scaleBarcode ?? null,
      modifierCodes: line.modifierCodes ?? [],
      serials: line.serials?.length ? line.serials : undefined,
    })),
    extraLines: extraLines
      .map((line) => ({ label: line.label.trim(), unitAmount: Number(line.unitAmount) }))
      .filter((line) => line.label && Number.isFinite(line.unitAmount) && line.unitAmount > 0),
  };
  const memberPreviewRequestKey = JSON.stringify(memberPreviewRequestBody);

  async function searchMember(term: string) {
    const q = term.trim();
    if (q.length < 3) { setMemberResults([]); return; }
    setMemberSearching(true);
    try {
      const res = await fetch(`/api/pos/member?q=${encodeURIComponent(q)}`, { headers: authHeaders, cache: "no-store" });
      const data = await res.json();
      setMemberResults(Array.isArray(data.members) ? data.members : []);
    } catch {
      setMemberResults([]);
    } finally {
      setMemberSearching(false);
    }
  }

  /** เปิดกล่องสมัคร โดยยกเบอร์ที่พนักงานพิมพ์ค้นไว้มาต่อ ไม่ต้องพิมพ์ซ้ำ */
  function openEnroll(prefill: string) {
    setEnrollPhone(prefill.replace(/[^0-9+]/g, ""));
    setEnrollName("");
    setEnrollStep("phone");
    setEnrollOpen(true);
  }

  async function enrollMemberFromPos() {
    const phone = enrollPhone.trim();
    if (!phone || !cashierId || !pin) {
      setNotice({ type: "error", text: posText("ต้องเลือกพนักงาน + ใส่ PIN ก่อนสมัครสมาชิก") });
      if (phone) focusCashierOrPin();
      return;
    }
    try {
      const res = await fetch("/api/pos/member", {
        method: "POST",
        headers: { ...authHeaders, "content-type": "application/json" },
        body: JSON.stringify({ phone, name: enrollName.trim() || null, cashierUserId: cashierId, pin }),
      });
      const data = await res.json();
      if (!res.ok || data.status === "INVALID") {
        setNotice({ type: "error", text: data.reason || data.error || posText("สมัครสมาชิกไม่สำเร็จ") });
        return;
      }
      // สมัครแล้วผูกเข้าบิลที่กำลังขายทันที — พนักงานไม่ต้องกลับไปค้นซ้ำ
      setMember(data.member);
      setEnrollOpen(false);
      setEnrollName("");
      setEnrollPhone("");
      setMemberQuery("");
      setMemberResults([]);
      setNotice({
        type: "ok",
        text: data.status === "ALREADY_MEMBER"
          ? posText("เบอร์นี้เป็นสมาชิกอยู่แล้ว · {v0}", { v0: data.member?.memberNo ?? "" })
          : posText("สมัครสมาชิกแล้ว · {v0}", { v0: data.member?.memberNo ?? "" }),
      });
    } catch (e: any) {
      setNotice({ type: "error", text: String(e?.message ?? e) });
    }
  }

  function clearMember() {
    setMember(null);
    setPointsToRedeem("");
    setRedeemOpen(false);
    setMemberPreview(null);
    setMemberPreviewAppliedKey(null);
    setMemberResults([]);
    setMemberQuery("");
  }

  /**
   * โหลดบัญชีเครดิตของลูกค้าที่เพิ่งผูกกับบิล (9.30)
   *
   * ล้มเงียบโดยตั้งใจ: ฐานที่ยังไม่ apply 9.30 หรือพนักงานที่ไม่มีสิทธิ์ `ar.view`
   * ต้องขายเงินสดต่อได้ตามปกติ — ผลคือปุ่ม "ขายเชื่อ" ไม่โผล่ ซึ่งถูกต้องแล้ว
   */
  async function loadArAccount(customerId: string) {
    if (!cashierId || !pin) return;
    try {
      const params = new URLSearchParams({ customerId, cashierUserId: cashierId });
      const res = await fetch(`/api/pos/ar?${params.toString()}`, { headers: { ...authHeaders, "x-pos-cashier-pin": pin } });
      if (!res.ok) { setArAccount(null); return; }
      const data = await res.json();
      setArAccount(data?.account ?? null);
    } catch {
      setArAccount(null);
    }
  }

  /** รับชำระหนี้ที่เคาน์เตอร์ — เงินสดเข้าลิ้นชักของกะที่เปิดอยู่ (server เป็นคนผูก) */
  async function collectReceivable() {
    if (!arAccount || !cashierId || !pin || busy) return;
    const amount = Number(collectAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setNotice({ type: "error", text: posText("ระบุยอดรับชำระก่อน") });
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/pos/ar/collect", {
        method: "POST",
        headers: { ...authHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          cashierUserId: cashierId,
          pin,
          accountId: arAccount.id,
          amount,
          method: collectMethod,
          reference: collectRef.trim() || null,
          // คีย์ต่อการกดหนึ่งครั้ง ไม่ใช่ต่อ signature ของคำขอ (บทเรียนจาก 9.5)
          idempotencyKey: `ar-${session?.device.code ?? "pos"}-${crypto.randomUUID()}`,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.status === "RECEIVED") {
        setNotice({
          type: "ok",
          text: posText("รับชำระหนี้ ฿{v0} · ตัด {v1} ใบ · เหลือค้าง ฿{v2}", { v0: baht(amount), v1: data.allocations?.length ?? 0, v2: baht(Number(data.balanceAfter ?? 0)) }),
        });
        setCollectOpen(false);
        setCollectAmount("");
        setCollectRef("");
        if (member?.customerId) void loadArAccount(member.customerId);
        return;
      }
      setNotice({
        type: "error",
        text: data?.status === "OVER_PAYMENT"
          ? posText("รับเกินยอดค้าง — ค้างอยู่ ฿{v0}", { v0: baht(Number(data.outstanding ?? 0)) })
          : data?.reason || data?.error || posText("รับชำระไม่สำเร็จ"),
      });
    } catch (e: any) {
      setNotice({ type: "error", text: String(e?.message ?? e) });
    } finally {
      setBusy(false);
    }
  }

  function clearPharmacyReviewState() {
    setPharmacyReviewLink(null);
    setPharmacyReviewOffer(null);
    pharmacyReviewRequestRef.current = null;
    clearPharmacistAuthorization();
  }

  /**
   * บิลติดกฎร้านยา — เสนอทางออกทั้งสองทางที่ร้านยาจริงใช้:
   * ให้เภสัชกรที่ยืนอยู่กด PIN อนุมัติเลย (ทางหลัก) หรือส่งเคสเข้าคิวถ้าต้องซักประวัติ
   * ยาว ๆ / เภสัชกรไม่อยู่ · เพดานจำนวนต่อครั้งไม่อยู่ในนี้เพราะ PIN ปลดไม่ได้ (9.29)
   */
  function notePharmacyBlock(data: any) {
    const status = String(data?.status ?? "");
    if (!status.startsWith("PHARMACY_")) return;
    // ใช้ชุดของ "เคาน์เตอร์" — ยาที่ต้องมีใบสั่งแพทย์ส่งเข้าคิวได้ด้วย (server รับแล้ว)
    // เดิมยื่นแค่ 2 สถานะ ทั้งที่ข้อความบอกให้ส่งเข้าคิวได้ → เภสัชกรไม่อยู่หน้าร้าน
    // = ทางตันสำหรับยากลุ่มนี้ทั้งที่มีทางไปต่ออยู่
    if (isPharmacistReviewableBlock(status, "counter")) {
      setPharmacyReviewOffer({ requiresSafetyCheck: status === "PHARMACY_SAFETY_CHECK_REQUIRED" });
    }
    if (status === "PHARMACY_QUANTITY_LIMIT_EXCEEDED") return;
    setPharmacistAuthOffer({ status, sku: data?.sku ? String(data.sku) : null });
  }

  /**
   * การอนุมัติของเภสัชกรผูกกับ "บิลใบนี้" เท่านั้น — ขายจบ/ล้างตะกร้าต้องหมดอายุทันที
   * ไม่ใช่ token ค้างที่บิลใบถัดไปหยิบไปใช้ได้เอง
   */
  function clearPharmacistAuthorization() {
    setPharmacistAuth(null);
    setPharmacistAuthOffer(null);
    setPharmacistAuthPin("");
    setPharmacistAuthNote("");
    setPharmacistAuthError(null);
  }

  /** ล้างทุกอย่างที่ผูกกับ "ลูกค้าคนนี้บิลนี้" — เรียกหลังขายจบทุกครั้ง */
  function clearBillCustomerState() {
    clearMember();
    setCouponCode("");
    setCouponOpen(false);
    clearManualDiscount();
    clearPharmacyReviewState();
    // ค่าบริการผูกกับบิลใบนี้ ไม่ใช่ค่าตั้งของเครื่อง — ขายจบต้องล้าง
    setExtraLines([]);
    setOpenItems([]);
    // บัญชีเครดิตผูกกับลูกค้าของบิลนี้ (9.30) — ค้างไว้ = บิลถัดไปเห็นวงเงินของคนก่อน
    clearArState();
  }

  function clearArState() {
    setArAccount(null);
    setCreditApproverOpen(false);
    setCreditApproverId("");
    setCreditApproverPin("");
    setCollectOpen(false);
    setCollectAmount("");
    setCollectRef("");
  }

  function resetBlindReturnState(options: { keepOpen?: boolean } = {}) {
    setBlindReason("");
    setBlindApproverId("");
    setBlindApproverPin("");
    for (const [who, attempt] of Object.entries(blindReturnRequestRef.current)) if (!attempt.unanswered) delete blindReturnRequestRef.current[who];
    if (!options.keepOpen) setBlindOpen(false);
  }

  function discardBlindReturnDraft(options: { nextTab?: PosTab; announce?: string | null } = {}) {
    setCart([]);
    clearBillCustomerState();
    setPayments([{ id: "pay-1", method: "CASH", amount: "", tendered: "", ref: "" }]);
    resetToSimpleCash();
    resetBlindReturnState();
    if (options.nextTab) setTab(options.nextTab);
    if (options.announce) setNotice({ type: "ok", text: options.announce });
  }

  function confirmDiscardBlindReturnDraft(nextStep: string, options: { nextTab?: PosTab } = {}) {
    if (!blindOpen) return true;
    if (cart.length === 0) {
      resetBlindReturnState();
      if (options.nextTab) setTab(options.nextTab);
      return true;
    }
    if (!window.confirm(posText("จะล้างรายการคืนไม่มีใบเสร็จ {v0} รายการเพื่อ{v1} ใช่หรือไม่?", { v0: cart.length, v1: nextStep }))) {
      return false;
    }
    discardBlindReturnDraft({
      nextTab: options.nextTab,
      announce: posText("ล้างรายการคืนไม่มีใบเสร็จแล้ว — {v0}ต่อได้", { v0: nextStep }),
    });
    return true;
  }

  function openBlindReturn() {
    if (blindOpen) return;
    if (
      (cart.length > 0 || openItems.length > 0 || extraLines.length > 0)
      && !window.confirm(posText("การเปิดโหมดคืนไม่มีใบเสร็จจะล้างตะกร้าปัจจุบันและข้อมูลลูกค้าของบิลนี้ ต้องการเริ่มใหม่หรือไม่?"))
    ) {
      return;
    }
    setCart([]);
    clearBillCustomerState();
    setPayments([{ id: "pay-1", method: "CASH", amount: "", tendered: "", ref: "" }]);
    resetToSimpleCash();
    resetBlindReturnState({ keepOpen: true });
    setBlindOpen(true);
    setReturnPanelOrderId(null);
    setNotice({ type: "ok", text: posText("เปิดโหมดคืนไม่มีใบเสร็จแล้ว — ยิงสินค้าที่ลูกค้านำมาคืนได้เลย") });
  }

  function closeBlindReturn() {
    if (cart.length > 0) {
      if (!window.confirm(posText("จะยกเลิกรายการคืนไม่มีใบเสร็จ {v0} รายการและล้างตะกร้านี้ ใช่หรือไม่?", { v0: cart.length }))) return;
      discardBlindReturnDraft({ announce: posText("ยกเลิกรายการคืนไม่มีใบเสร็จแล้ว") });
      return;
    }
    resetBlindReturnState();
  }

  function switchTab(nextTab: PosTab) {
    if (stockReceiveRequestRef.current) {
      setNotice({ type: "error", text: posText("กรุณาตรวจผลรายการรับสินค้าเดิมก่อนเปลี่ยนงาน") });
      return;
    }
    if (nextTab === tab) return;
    if (blindOpen && nextTab !== "returns") {
      const tabLabel = POS_TABS(posText).find((item) => item.key === nextTab)?.label ?? nextTab;
      confirmDiscardBlindReturnDraft(posText("ไปแท็บ{v0}", { v0: tabLabel }), { nextTab });
      return;
    }
    if (nextTab === "boardgame" && notice?.type === "ok") setNotice(null);
    setTab(nextTab);
  }

  function openPendingRefundQueue() {
    setTab("returns");
    setRecentOpen(true);
    setReturnReceiptFilter("pending");
    void loadRecentReceipts("");
  }

  function revealReceiptInReturnList(row: Receipt) {
    const orderId = row.orderId ?? null;
    setTab("returns");
    setRecentOpen(true);
    setReturnReceiptFilter("pending");
    setHistoryOrderId(orderId);
    const canReturnHere =
      Boolean(orderId) &&
      row.posDeviceId === session?.device.id &&
      row.orderStatus !== "RETURNED" &&
      row.lines.some((line) => (line.refundablePackQty ?? 0) > 0);
    if (canReturnHere) setReturnPanelOrderId(orderId);
    setHighlightedReceiptOrderId(orderId);
    window.setTimeout(() => {
      if (!orderId) return;
      const card = receiptCardRefs.current[orderId];
      if (!card) return;
      card.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 80);
    window.setTimeout(() => {
      setHighlightedReceiptOrderId((current) => (current === orderId ? null : current));
    }, 2600);
  }

  function buildParkedCartSnapshot(): ParkedCartSnapshot {
    return {
      version: 2,
      lines: cart,
      member,
      pointsToRedeem,
      couponCode,
      extraLines,
      openItems,
      pharmacyReview: pharmacyReviewLink
        ? {
            assessmentId: pharmacyReviewLink.assessmentId,
            caseCode: pharmacyReviewLink.caseCode,
            requiresSafetyCheck: pharmacyReviewLink.requiresSafetyCheck,
          }
        : null,
    };
  }

  function restoreBillFromSnapshot(
    snapshot: ParkedCartSnapshot,
    reviewStatus: string | null = null,
  ) {
    setCart(snapshot.lines);
    setMember(snapshot.member ?? null);
    setPointsToRedeem(snapshot.pointsToRedeem ?? "");
    setCouponCode(snapshot.couponCode ?? "");
    setCouponOpen(Boolean(snapshot.couponCode?.trim()));
    setExtraLines(snapshot.extraLines ?? []);
    setOpenItems(snapshot.openItems ?? []);
    setPharmacyReviewLink(
      snapshot.pharmacyReview?.assessmentId && snapshot.pharmacyReview.caseCode
        ? {
            assessmentId: snapshot.pharmacyReview.assessmentId,
            caseCode: snapshot.pharmacyReview.caseCode,
            status: reviewStatus,
            requiresSafetyCheck: snapshot.pharmacyReview.requiresSafetyCheck,
          }
        : null,
    );
    setPharmacyReviewOffer(null);
    setMemberPreview(null);
    setMemberPreviewAppliedKey(null);
    clearManualDiscount();
  }

  function suggestedPharmacyParkLabel() {
    const memberName = member?.name?.trim();
    if (memberName) return memberName;
    const hhmm = new Date().toLocaleTimeString(posText.locale, { hour: "2-digit", minute: "2-digit" });
    return posText("เคสเภสัช {v0}", { v0: hhmm });
  }

  /** ส่วนลดมืออนุมัติเป็นราย "บิล" ไม่ใช่รายกะ — ขายจบต้องล้างทุกครั้ง ไม่งั้นบิล
      ถัดไปได้ส่วนลดที่หัวหน้าไม่เคยอนุมัติ */
  function clearManualDiscount() {
    setApprovedDiscount(null);
    setDiscountDraft("");
    setDiscountReasonDraft("");
    setDiscountApproverPin("");
    setDiscountError(null);
    setDiscountOpen(false);
  }

  // ---- พักบิล (7.97) ------------------------------------------------
  // ตะกร้าที่พักไม่จองสต็อก จึงไม่มีอะไรต้องคืนตอนทิ้ง และของอาจหมดตอนเรียกกลับ
  // ซึ่ง createOrder จะปฏิเสธเองด้วย INSUFFICIENT — จอไม่ต้องเดาแทน

  /**
   * `silent` = รอบอัตโนมัติเบื้องหลัง — ไม่หมุน spinner และไม่เขียนทับข้อความที่คนกำลังอ่าน
   * รอบเบื้องหลังที่ล้มแล้วขึ้น error ทุก 15 วินาทีคือเสียงรบกวนที่สอนให้คนเลิกอ่าน notice
   */
  function publishIncomingFeedHealth(health: PosIncomingFeedHealth) {
    setIncomingFeedHealth(health);
    onIncomingFeedHealthChange?.(health);
  }

  async function refreshIncomingOrders(
    silent = false,
    signal?: AbortSignal,
    reportFailure = true,
  ): Promise<boolean> {
    if (!token) return false;
    const requestSequence = ++incomingRequestSequenceRef.current;
    if (!silent) {
      setIncomingLoading(true);
      if (incomingFeedHealth.status !== "LIVE") {
        publishIncomingFeedHealth({ status: "CHECKING", error: null });
      }
    }
    try {
      const res = await fetch("/api/pos/restaurant/incoming", { headers: authHeaders, cache: "no-store", signal });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(incomingHttpFailure(res, data, "GET"));
      const orders: IncomingRestaurantOrder[] = Array.isArray(data.orders) ? data.orders : [];
      // Realtime, the manual reload button and the reconciliation poll can overlap. Never let an
      // older response that arrived late put a removed order/badge back on screen.
      if (requestSequence < incomingAppliedSequenceRef.current) return true;
      incomingAppliedSequenceRef.current = requestSequence;
      // ผูกเสียงกับ transition ที่ต้องมีคนทำ ไม่ใช่จำนวนออร์เดอร์ทั้งหมด: รอรับ, พร้อมส่งมอบ,
      // เลย deadline, provider ยกเลิก หรือคำสั่ง provider ล้มเหลวจะได้คีย์คนละตัว
      const actionKeys = incomingOrderAttentionKeys(orders);
      if (newAlertIds(knownIncomingActionKeys.current, actionKeys).length > 0) {
        alerts.notify("CHAT_REQUEST");
        void requestDesktopOperationalAttention();
      }
      knownIncomingActionKeys.current = new Set(actionKeys);
      const repeat = evaluateAlertRepeat(incomingRepeatRef.current, {
        pending: actionKeys.length > 0,
        now: Date.now(),
        repeatSeconds: alerts.settings.repeatSeconds,
        maxRepeats: alerts.settings.maxRepeats,
      });
      incomingRepeatRef.current = repeat.state;
      if (repeat.play) alerts.notify("CHAT_REQUEST");
      setIncomingOrders(orders);
      setIncomingRefunds(Array.isArray(data.refunds) ? data.refunds : []);
      const deliveryControls = Array.isArray(data?.config?.deliveryIntakeControls)
        ? data.config.deliveryIntakeControls : [];
      const deliveryIntake = summarizeDeliveryIntakeControls(deliveryControls);
      const nextRestaurantPaused = data?.config?.paused === true;
      setRestaurantOrdersPaused(nextRestaurantPaused);
      setDeliveryPlatformsPaused(deliveryIntake.branchPaused);
      setDeliveryIntakeState(deliveryIntake.state);
      setDeliveryPauseControlledElsewhere(deliveryIntake.controlledElsewhere);
      setDeliveryPauseNeedsManualAction(deliveryIntake.needsManualAction);
      onIncomingOrdersChange?.({
        orders,
        restaurantOrdersPaused: nextRestaurantPaused,
        deliveryPlatformsPaused: deliveryIntake.branchPaused,
        deliveryIntakeState: deliveryIntake.state,
        deliveryPauseControlledElsewhere: deliveryIntake.controlledElsewhere,
        deliveryPauseNeedsManualAction: deliveryIntake.needsManualAction,
      });
      if (requestSequence === incomingRequestSequenceRef.current) {
        publishIncomingFeedHealth({ status: "LIVE", error: null });
      }
      return true;
    } catch (error: unknown) {
      const failure = incomingRequestFailure(error, "GET");
      // A late failure from an older overlapping request must not overwrite a newer success.
      if (requestSequence === incomingRequestSequenceRef.current) {
        publishIncomingFeedHealth({ status: "STALE", error: failure });
      }
      if (!silent) {
        if (reportFailure) setNotice({ type: "error", text: failure });
        return false;
      }
      // โยนต่อเฉพาะรอบอัตโนมัติ — hook ต้องรู้ว่ารอบนั้นล้มเพื่อขึ้นป้าย "ขาดการเชื่อมต่อ"
      // ⚠️ ห้ามโยนในรอบที่คนกด: `mutateIncomingOrder` เรียกตัวนี้ต่อท้ายในบล็อก try ของมัน
      // รอบรีเฟรชที่ล้มจะไปเขียนทับ "รับออร์เดอร์แล้ว" เป็น "ทำรายการไม่สำเร็จ" ทั้งที่สำเร็จไปแล้ว
      throw new Error(failure);
    } finally {
      if (!silent) setIncomingLoading(false);
    }
  }

  async function mutateIncomingOrder(body: Record<string, unknown>): Promise<Record<string, any> | null> {
    if (!cashierId || !pin) {
      setNotice({ type: "error", text: posText("เลือกพนักงานและใส่ PIN ก่อนทำรายการ") });
      return null;
    }
    setIncomingLoading(true);
    try {
      const res = await fetch("/api/pos/restaurant/incoming", {
        method: "POST",
        headers: { ...authHeaders, "content-type": "application/json" },
        body: JSON.stringify({ ...body, cashierUserId: cashierId, cashierPin: pin }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok && body.action === "cancel_lines" && data?.status === "APPROVAL_REQUIRED"
          && !body.managerUserId) {
        const managers = (session?.approvers ?? []).filter((candidate) =>
          candidate.id !== cashierId && candidate.approvals.includes("restaurant.floor.manage")
        );
        if (managers.length === 0) throw new Error(posText("ส่วนต่างเกินเพดาน แต่ไม่มีผู้จัดการคนอื่นที่มีสิทธิ์ยืนยัน"));
        const choices = managers.map((manager, index) =>
          `${index + 1}. ${manager.name || manager.email || manager.id.slice(0, 8)}`
        ).join("\n");
        const selected = Number(window.prompt(
          posText("ส่วนต่างที่ร้านรับเกินเพดาน เลือกผู้จัดการคนอื่นเพื่อยืนยัน\n{v0}", { v0: choices }),
          "1"
        ));
        const manager = Number.isInteger(selected) ? managers[selected - 1] : null;
        if (!manager) throw new Error(posText("ยังไม่ได้เลือกผู้จัดการที่ยืนยัน"));
        const managerPin = window.prompt(posText("PIN ของ {v0}", { v0: manager.name || manager.email || posText("ผู้จัดการ") }), "") ?? "";
        if (!managerPin) throw new Error(posText("ต้องใส่ PIN ผู้จัดการเพื่อยืนยันส่วนต่าง"));
        return await mutateIncomingOrder({ ...body, managerUserId: manager.id, managerPin });
      }
      if (!res.ok) throw new Error(incomingHttpFailure(res, data, "POST"));
      const successText = body.action === "accept"
        ? posText("รับออร์เดอร์แล้ว · ส่งเข้าครัว {v0} ใบ", { v0: Number(data.ticketsCreated ?? 0) })
        : body.action === "cancel_lines"
          ? posText("ตัดรายการแล้ว · คืนลูกค้า ฿{v0}{v1}", { v0: baht(Number(data.refundAmount ?? 0)), v1: Number(data.pricingAdjustmentAmount ?? 0) > 0 ? posText(" · ส่วนต่างราคา ฿{v0}", { v0: baht(Number(data.pricingAdjustmentAmount)) }) : "" })
          : body.action === "delivery_ready" ? posText("บันทึกว่าอาหารพร้อมแล้ว")
            : body.action === "delivery_handoff" ? posText("บันทึกการส่งมอบให้ไรเดอร์และตัดสต็อกแล้ว")
              : body.paused ? posText("หยุดรับออร์เดอร์ออนไลน์ชั่วคราวแล้ว") : posText("เปิดรับออร์เดอร์ออนไลน์แล้ว");
      const refreshed = await refreshIncomingOrders(false, undefined, false);
      setNotice({
        type: "ok",
        text: refreshed
          ? successText
          : posText("{v0} · แต่ยังโหลดสถานะล่าสุดไม่ได้ กด “โหลดใหม่” ก่อนทำรายการต่อ", { v0: successText }),
      });
      return data;
    } catch (error: unknown) {
      setNotice({ type: "error", text: incomingRequestFailure(error, "POST") });
      return null;
    } finally {
      setIncomingLoading(false);
    }
  }

  async function cancelIncomingLine(order: IncomingRestaurantOrder, item: IncomingRestaurantOrder["items"][number]) {
    const merchantCause = window.confirm(posText("เมนูนี้หมด/ร้านส่งไม่ได้ใช่หรือไม่?\nตกลง = ร้านเป็นเหตุ · ยกเลิก = ลูกค้าเปลี่ยนใจ"));
    const detail = window.prompt(posText("บันทึกรายละเอียดสั้น ๆ (ข้อความนี้ใช้ใน audit และแจ้งลูกค้า)"), "")?.trim();
    if (!detail) return;
    const result = await mutateIncomingOrder({
      action: "cancel_lines",
      orderId: order.id,
      idempotencyKey: crypto.randomUUID(),
      note: detail,
      lines: [{
        orderItemId: item.orderItemId,
        packQty: item.qty,
        cause: merchantCause ? "MERCHANT_OUT_OF_STOCK" : "CUSTOMER_CHANGED",
      }],
    });
    if (result && merchantCause && window.confirm(posText("ปิดเมนู “{v0}” เป็นหมดวันนี้ที่สาขานี้ด้วยหรือไม่?", { v0: item.name }))) {
      setIncomingLoading(true);
      try {
        const res = await fetch("/api/pos/restaurant/menu", {
          method: "POST",
          headers: { ...authHeaders, "content-type": "application/json" },
          body: JSON.stringify({
            cashierUserId: cashierId,
            cashierPin: pin,
            productSku: item.sku,
            unavailable: true,
            reason: detail,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data?.error ?? `HTTP ${res.status}`);
        setNotice({ type: "ok", text: posText("ตัดรายการและปิดเมนู “{v0}” เป็นหมดวันนี้แล้ว", { v0: item.name }) });
      } catch (error: any) {
        setNotice({ type: "error", text: posText("ตัดรายการสำเร็จ แต่ปิดเมนูไม่สำเร็จ: {v0}", { v0: String(error?.message ?? error) }) });
      } finally {
        setIncomingLoading(false);
      }
    }
  }

  async function rejectIncomingOrder(order: IncomingRestaurantOrder) {
    if (order.items.length === 0) {
      setNotice({ type: "error", text: posText("ออร์เดอร์นี้ไม่มีรายการคงเหลือให้ปฏิเสธ") });
      return;
    }
    const deadlineExpired = order.acceptanceDeadlineAt
      ? Date.parse(order.acceptanceDeadlineAt) <= Date.now() : false;
    const defaultCause = ["CANCELLED", "REJECTED", "EXPIRED"].includes(order.providerStatus ?? "")
      ? "PLATFORM_CANCELLED"
      : deadlineExpired ? "ACCEPTANCE_TIMEOUT"
        : ["FAILED", "MANUAL_ACTION_REQUIRED"].includes(order.providerCommandStatus ?? "")
          ? "INTEGRATION_FAILURE" : "STORE_CLOSED";
    const cause = window.prompt(
      posText("เหตุผลที่ยกเลิกยอดคงเหลือทั้งออร์เดอร์\n")
      + posText("MERCHANT_OUT_OF_STOCK = วัตถุดิบหมด\nCUSTOMER_CHANGED = ลูกค้าเปลี่ยนใจ\n")
      + posText("PLATFORM_CANCELLED = provider ยกเลิก\nRIDER_UNAVAILABLE = ไม่มีไรเดอร์\n")
      + posText("ACCEPTANCE_TIMEOUT = เลยเวลารับ\nSTORE_CLOSED = ร้านปิด/รับไม่ไหว\n")
      + posText("INTEGRATION_FAILURE = ระบบเชื่อมต่อล้มเหลว\nDUPLICATE_FRAUDULENT_EVENT = รายการซ้ำ/น่าสงสัย"),
      defaultCause,
    )?.trim().toUpperCase();
    if (!cause || !(RESTAURANT_CANCELLATION_CAUSES as readonly string[]).includes(cause)) {
      if (cause) setNotice({ type: "error", text: posText("เหตุผลยกเลิกไม่อยู่ในรายการที่ระบบรองรับ") });
      return;
    }
    const detail = window.prompt(posText("บันทึกรายละเอียดสำหรับ audit และการประสาน provider"), "")?.trim();
    if (!detail) return;
    if (!window.confirm(posText("ยืนยันยกเลิกยอดคงเหลือทั้งออร์เดอร์? ระบบจะคืนสต็อกและเปิดงานคืนเงินตามช่องทางเดิม"))) return;
    const result = await mutateIncomingOrder({
      action: "cancel_lines",
      orderId: order.id,
      idempotencyKey: crypto.randomUUID(),
      note: detail,
      lines: order.items.map((item) => ({
        orderItemId: item.orderItemId,
        packQty: item.qty,
        cause,
      })),
    });
    if (result && order.provider) {
      setNotice({
        type: "ok",
        text: posText("ปฏิเสธใน BMS POS+ แล้ว · ตรวจและยืนยันการปฏิเสธบน provider tablet ด้วยจนกว่า Reject API จะผ่าน live gate"),
      });
    }
  }

  async function markIncomingDeliveryReady(order: IncomingRestaurantOrder) {
    const confirmed = window.confirm(posText("ยืนยันว่าอาหารและเครื่องดื่มทุกชิ้นพร้อมส่งมอบแล้ว?"));
    if (!confirmed) return;
    await mutateIncomingOrder({
      action: "delivery_ready",
      orderId: order.id,
      idempotencyKey: crypto.randomUUID(),
    });
  }

  async function handoffIncomingDelivery(order: IncomingRestaurantOrder) {
    const bagText = window.prompt(posText("จำนวนถุงที่ส่งมอบ"), "1")?.trim();
    if (!bagText) return;
    const bagCount = Number(bagText);
    if (!Number.isInteger(bagCount) || bagCount < 1) {
      setNotice({ type: "error", text: posText("จำนวนถุงต้องเป็นจำนวนเต็มอย่างน้อย 1") });
      return;
    }
    const pickupCode = window.prompt(posText("Pickup code (ถ้ามี)"), "")?.trim() || null;
    const riderReference = window.prompt(posText("Rider reference (ถ้ามี)"), "")?.trim() || null;
    if (!window.confirm(posText("ตรวจครบแล้ว: อาหาร · เครื่องดื่ม · เครื่องปรุง · จำนวนถุง · ซีลถุง · เลขออร์เดอร์"))) return;
    await mutateIncomingOrder({
      action: "delivery_handoff",
      orderId: order.id,
      idempotencyKey: crypto.randomUUID(),
      pickupCode,
      riderReference,
      bagCount,
      checklist: {
        foodComplete: true,
        drinksComplete: true,
        condimentsComplete: true,
        bagCountCorrect: true,
        bagSealed: true,
        orderNumberMatched: true,
      },
    });
  }

  async function settleIncomingRefund(refund: IncomingRefund) {
    const externalRef = window.prompt(posText("เลขอ้างอิงการโอนคืน"), "")?.trim();
    if (!externalRef) return;
    setIncomingLoading(true);
    try {
      const res = await fetch("/api/pos/refund-settlement", {
        method: "POST", headers: { ...authHeaders, "content-type": "application/json" },
        body: JSON.stringify({ allocationId: refund.id, userId: cashierId, pin, externalRef }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error ?? data?.status ?? `HTTP ${res.status}`);
      setNotice({ type: "ok", text: posText("ปิดคิวคืนเงิน ฿{v0} แล้ว · {v1}", { v0: baht(refund.amount), v1: externalRef }) });
      await refreshIncomingOrders();
    } catch (error: any) {
      setNotice({ type: "error", text: posText("ปิดคิวคืนเงินไม่สำเร็จ: {v0}", { v0: String(error?.message ?? error) }) });
    } finally { setIncomingLoading(false); }
  }

  async function refreshParked() {
    if (!token) return;
    try {
      const res = await fetch("/api/pos/park", { headers: authHeaders });
      if (res.ok) setParked((await res.json()).parked ?? []);
    } catch { /* รายการบิลพักหายชั่วคราวไม่ควรทำให้จอขายพัง */ }
  }

  function closeParkDialog() {
    if (parkBusyRef.current) return;
    setParkOpen(false);
    setParkLabel("");
    setParkError(null);
    window.setTimeout(() => scanRef.current?.focus(), 0);
  }

  async function doParkSale() {
    // กดซ้ำระหว่างรอคำตอบ = บิลพักซ้ำสองใบ จึงกันด้วย ref ไม่ใช่ state ที่อัปเดตช้ากว่านิ้ว
    if (parkBusyRef.current) return;
    if (cart.length === 0 && openItems.length === 0) { setParkError(posText("ตะกร้าว่าง")); return; }
    // ค่าเล่นไม่ได้อยู่ในตะกร้าที่พัก — พักไปแล้วค่าเล่นจะค้างไปรวมกับบิลของลูกค้าคนถัดไป
    if (boardGameCheckout) { setParkError(posText("บิลนี้มีค่าเล่นบอร์ดเกม พักไม่ได้ — รับชำระหรือล้างบิลก่อน")); return; }
    if (!parkLabel.trim()) { setParkError(posText("ตั้งชื่อบิลก่อน เช่น ชื่อลูกค้า")); return; }
    if (!cashierId) { setParkError(posText("เลือกผู้ขายก่อน")); return; }
    parkBusyRef.current = true;
    setParkBusy(true);
    setParkError(null);
    try {
      const res = await fetch("/api/pos/park", {
        method: "POST",
        headers: { ...authHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          action: "park", cashierUserId: cashierId, label: parkLabel.trim(),
          cart: buildParkedCartSnapshot(), itemCount: itemCount, subtotalHint: total + openItemTotal,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setParkError(data.status === "TOO_MANY"
          ? posText("พักได้สูงสุด {v0} บิลต่อกะ — เคลียร์บิลเก่าก่อน", { v0: data.limit })
          : data.error ?? posText("พักบิลไม่สำเร็จ"));
        return;
      }
      // ล้างตะกร้าและบริบทลูกค้าทั้งหมด — บิลถัดไปต้องเริ่มจากศูนย์จริง ๆ
      setCart([]);
      clearBillCustomerState();
      setPayments([{ id: "pay-1", method: "CASH", amount: "", tendered: "", ref: "" }]);
      resetToSimpleCash();
      setParkLabel("");
      setParkOpen(false);
      void refreshParked();
      setNotice({ type: "ok", text: posText("พักบิลแล้ว") });
      window.setTimeout(() => scanRef.current?.focus(), 0);
    } catch {
      // ไม่รู้ว่าคำขอไปถึงหรือไม่ — เก็บตะกร้าไว้ และโหลดรายการให้เห็นว่าพักไปแล้วหรือยัง
      void refreshParked();
      setParkError(posText("พักบิลไม่สำเร็จ — ดูรายการบิลที่พักไว้ก่อนกดอีกครั้ง"));
    } finally {
      parkBusyRef.current = false;
      setParkBusy(false);
    }
  }

  async function doResumeParked(parkedId: string) {
    if (cart.length > 0 || openItems.length > 0 || extraLines.length > 0) {
      setNotice({ type: "error", text: posText("ตะกร้ายังมีของ — ปิดบิลหรือพักบิลปัจจุบันก่อน") });
      return;
    }
    const row = parked.find((candidate) => candidate.id === parkedId) ?? null;
    try {
      const res = await fetch("/api/pos/park", {
        method: "POST",
        headers: { ...authHeaders, "content-type": "application/json" },
        body: JSON.stringify({ action: "resume", parkedId }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 409 && data?.status === "PHARMACY_REVIEW_PENDING") {
          const caseCode = String(data.caseCode ?? row?.pharmacyReview?.caseCode ?? "").trim();
          setNotice({
            type: "error",
            text: pharmacyReviewBlockedResumeMessage(caseCode, data?.reviewStatus ?? row?.pharmacyReview?.status ?? null, posText),
          });
          return;
        }
        setNotice({ type: "error", text: posText("ไม่พบบิลพักใบนี้ (อาจถูกเรียกไปแล้วจากอีกเครื่อง)") });
        return;
      }
      const snapshot = parseParkedCartSnapshot(data.cart);
      restoreBillFromSnapshot(snapshot, row?.pharmacyReview?.status ?? (row?.pharmacyReview ? "APPROVED" : null));
      setPayments([{ id: "pay-1", method: "CASH", amount: "", tendered: "", ref: "" }]);
      resetToSimpleCash();
      void refreshParked();
      setNotice({ type: "ok", text: posText("เรียกบิล \"{v0}\" กลับมาแล้ว — ราคาคิดใหม่ตอนกดรับเงิน", { v0: data.label }) });
    } catch (e: any) {
      setNotice({ type: "error", text: String(e?.message ?? e) });
    }
  }

  /**
   * แนบหลักฐานทางคลินิกเข้าเคสที่พักไว้ — ทำได้เฉพาะเมื่อมีเคสจริงแล้ว
   * ไม่คืนตัวหลักฐานกลับมาแสดงที่เครื่องขาย (เขียนได้ อ่านไม่ได้)
   */
  async function attachPharmacyEvidence(kind: "PRESCRIPTION_IMAGE" | "PRESCRIPTION_REF" | "COUNSELING_NOTE", payload: File | string) {
    if (!pharmacyReviewLink || !cashierId || !pin) return;
    setEvidenceBusy(true);
    try {
      const form = new FormData();
      form.append("cashierUserId", cashierId);
      form.append("pin", pin);
      form.append("assessmentId", pharmacyReviewLink.assessmentId);
      form.append("kind", kind);
      if (payload instanceof File) form.append("file", payload);
      else form.append("textValue", payload);
      const res = await fetch("/api/pos/pharmacy-evidence", {
        method: "POST",
        headers: authHeaders,
        body: form,
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error || `HTTP ${res.status}`);
      setEvidenceAdded((n) => n + 1);
      setEvidenceNote("");
      setNotice({ type: "ok", text: posText("แนบหลักฐานเข้าเคสเภสัชแล้ว") });
    } catch (e: any) {
      setNotice({ type: "error", text: String(e?.message ?? e) });
    } finally {
      setEvidenceBusy(false);
    }
  }

  async function requestPharmacyReviewFromPos() {
    if (!session?.shift) { setNotice({ type: "error", text: posText("ยังไม่ได้เปิดกะ") }); return; }
    if (!cashierId || !pin) { setNotice({ type: "error", text: posText("เลือกผู้ขายและใส่ PIN ก่อน") }); focusCashierOrPin(); return; }
    if (openItems.length > 0) { setNotice({ type: "error", text: posText("บิลส่งเภสัชกรไม่รองรับสินค้าชั่วคราว — ปิดหรือลบรายการชั่วคราวก่อน") }); return; }
    if (cart.length === 0) { setNotice({ type: "error", text: posText("ตะกร้าว่าง") }); return; }
    setPharmacyReviewBusy(true);
    setNotice(null);
    try {
      const label = parkLabel.trim() || suggestedPharmacyParkLabel();
      const signature = JSON.stringify({
        shiftId: session.shift.id,
        cashierUserId: cashierId,
        customerId: member?.customerId ?? null,
        requiresSafetyCheck: pharmacyReviewOffer?.requiresSafetyCheck === true,
        lines: cart.map((line) => ({
          sku: line.sku,
          size: line.size,
          packQty: line.packQty,
          packCode: line.packCode,
          scaleBarcode: line.scaleBarcode ?? null,
          modifierCodes: line.modifierCodes ?? [],
          serials: line.serials?.length ? [...line.serials] : [],
        })),
      });
      if (pharmacyReviewRequestRef.current?.signature !== signature) {
        pharmacyReviewRequestRef.current = {
          signature,
          key: `pharmacy-review-${session.device.code}-${session.shift.id.slice(0, 8)}-${crypto.randomUUID()}`,
        };
      }
      const res = await fetch("/api/pos/pharmacy-review", {
        method: "POST",
        headers: { ...authHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          shiftId: session.shift.id,
          cashierUserId: cashierId,
          idempotencyKey: pharmacyReviewRequestRef.current.key,
          pin,
          customerId: member?.customerId ?? null,
          label,
          lines: cart.map((line) => ({
            sku: line.sku,
            size: line.size,
            packQty: line.packQty,
            packCode: line.packCode,
            scaleBarcode: line.scaleBarcode ?? null,
            modifierCodes: line.modifierCodes ?? [],
            serials: line.serials?.length ? line.serials : undefined,
          })),
          parkedCart: buildParkedCartSnapshot(),
          itemCount,
          subtotalHint: total,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data?.status === "REVIEW_REQUESTED_UNPARKED") {
          const assessmentId = String(data.assessmentId ?? "").trim();
          const caseCode = String(data.caseCode ?? "").trim();
          if (assessmentId && caseCode) {
            setPharmacyReviewLink({
              assessmentId,
              caseCode,
              status: "PENDING",
              requiresSafetyCheck: data?.requiresSafetyCheck === true || pharmacyReviewOffer?.requiresSafetyCheck === true,
            });
            setPharmacyReviewOffer(null);
          }
          setParkError(
            posText("สร้างเคส {v0} ได้แล้ว แต่พักบิลไม่สำเร็จ{v1} — โปรดตั้งชื่อแล้วพักบิลเองหรือเคลียร์บิลพักเก่า", { v0: data.caseCode ?? "", v1: Number.isFinite(Number(data.limit)) ? posText(" (เต็ม {v0} บิล)", { v0: Number(data.limit) }) : "" }),
          );
          setParkLabel(label);
          setParkOpen(true);
          return;
        }
        if (res.status < 500) {
          pharmacyReviewRequestRef.current = null;
        }
        setNotice({ type: "error", text: data?.reason ?? data?.error ?? describeFailure(data) });
        return;
      }
      pharmacyReviewRequestRef.current = null;
      setCart([]);
      clearBillCustomerState();
      setPayments([{ id: "pay-1", method: "CASH", amount: "", tendered: "", ref: "" }]);
      resetToSimpleCash();
      setParkLabel("");
      setParkOpen(false);
      void refreshParked();
      setNotice({
        type: "ok",
        text: posText("ส่งเคส {v0} ให้เภสัชกรแล้ว และพักบิลไว้เรียบร้อย", { v0: data.caseCode ?? "" }),
      });
    } catch (e: any) {
      setNotice({ type: "error", text: String(e?.message ?? e) });
    } finally {
      setPharmacyReviewBusy(false);
    }
  }

  async function doDropParked(parkedId: string) {
    try {
      await fetch("/api/pos/park", {
        method: "POST",
        headers: { ...authHeaders, "content-type": "application/json" },
        body: JSON.stringify({ action: "drop", parkedId }),
      });
      void refreshParked();
    } catch { /* ทิ้งไม่สำเร็จก็แค่ยังอยู่ในรายการ ไม่ต้องรบกวนพนักงาน */ }
  }

  // ---- เงินเข้า-ออกลิ้นชัก (7.97) ------------------------------------

  async function refreshCashMoves() {
    if (!token) return;
    try {
      const res = await fetch("/api/pos/cash-movement", { headers: authHeaders });
      if (res.ok) setCashMoves((await res.json()).movements ?? []);
    } catch { /* ไม่สำคัญพอจะขัดจังหวะการขาย */ }
  }

  async function doCashMovement() {
    if (!cashierId || !pin) { setNotice({ type: "error", text: posText("เลือกผู้ทำรายการและใส่ PIN ก่อน") }); focusCashierOrPin(); return; }
    if (!cashMoveAmount) { setNotice({ type: "error", text: posText("ใส่จำนวนเงิน") }); focusLater(cashMoveAmountRef); return; }
    if (!cashMoveReason.trim()) { setNotice({ type: "error", text: posText("ใส่เหตุผล") }); focusLater(cashMoveReasonRef); return; }
    if (cashMoveDir === "IN" && !cashMoveExternalConfirmed) {
      setNotice({
        type: "error",
        text: posText("ยอดขายเงินสดถูกนับเข้าลิ้นชักอัตโนมัติแล้ว · ยืนยันก่อนว่าเงินก้อนนี้มาจากนอกยอดขาย"),
      });
      return;
    }
    if (cashMoveDir === "OUT" && (!cashApproverId || !cashApproverPin)) {
      setNotice({ type: "error", text: posText("เงินออกจากลิ้นชักต้องมีหัวหน้าอนุมัติ") });
      if (!cashApproverId) focusLater(cashApproverSelectRef);
      else focusLater(cashApproverPinRef);
      return;
    }
    try {
      const signature = JSON.stringify({
        shiftId: session?.shift?.id ?? null,
        direction: cashMoveDir,
        amount: Number(cashMoveAmount),
        reason: cashMoveReason.trim(),
        cashierUserId: cashierId,
        approverUserId: cashMoveDir === "OUT" ? cashApproverId : null,
      });
      if (cashMovementRequestRef.current?.signature !== signature) {
        cashMovementRequestRef.current = { signature, key: `cash-move-${crypto.randomUUID()}` };
      }
      const res = await fetch("/api/pos/cash-movement", {
        method: "POST",
        headers: { ...authHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          direction: cashMoveDir, amount: Number(cashMoveAmount), reason: cashMoveReason.trim(),
          cashierUserId: cashierId, pin,
          approverUserId: cashMoveDir === "OUT" ? cashApproverId : null,
          approverPin: cashMoveDir === "OUT" ? cashApproverPin : null,
          idempotencyKey: cashMovementRequestRef.current.key,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({ type: "error", text: data.status === "WOULD_OVERDRAW"
          ? (data.available == null
              ? posText("จำนวนเงินมากกว่าที่ควรมีในลิ้นชัก — ตรวจตัวเลขอีกครั้ง")
              : posText("เงินในลิ้นชักที่ควรมีอยู่ ฿{v0} — ถอนมากกว่านี้ไม่ได้", { v0: baht(data.available) }))
          : data.error ?? data.reason ?? posText("บันทึกไม่สำเร็จ") });
        return;
      }
      cashMovementRequestRef.current = null;
      setCashMoveAmount(""); setCashMoveReason(""); setCashMoveExternalConfirmed(false); setCashApproverPin("");
      void refreshCashMoves();
      setNotice({
        type: "ok",
        text: data.drawerAfter == null
          ? posText("บันทึกแล้ว (ร้านนี้เปิดโหมดนับปิดตา — ไม่แสดงยอดที่ควรมีจนกว่าจะปิดกะ)")
          : posText("บันทึกแล้ว · เงินในลิ้นชักที่ควรมีตอนนี้ ฿{v0}", { v0: baht(data.drawerAfter) }),
      });
    } catch (e: any) {
      setNotice({ type: "error", text: String(e?.message ?? e) });
    }
  }

  // ---- ค่าใช้จ่ายเงินสดย่อย (9.7) ----------------------------------

  async function refreshExpenses() {
    if (!token || !cashierId || !pin) return;
    const requestSeq = ++expenseRefreshSeqRef.current;
    try {
      const res = await fetch("/api/pos/expense", {
        method: "POST",
        headers: { ...authHeaders, "content-type": "application/json" },
        body: JSON.stringify({ action: "list", cashierUserId: cashierId, pin }),
        cache: "no-store",
      });
      if (requestSeq !== expenseRefreshSeqRef.current) return;
      if (res.ok) {
        const data = await res.json();
        if (requestSeq !== expenseRefreshSeqRef.current) return;
        setExpenseAccessError(null);
        setExpenses(data.expenses ?? []);
        setCanUsePersonalFunds(Boolean(data.canUsePersonalFunds));
        setCanManagePettyCash(Boolean(data.canManagePettyCash));
        setPettyCashBalance(Number(data.pettyCashWallet?.balance ?? 0));
        setPettyCashEntries(data.pettyCashWallet?.entries ?? []);
      } else {
        const data = await res.json().catch(() => ({}));
        setExpenseAccessError(data?.error ?? posText("โหลดสิทธิ์และยอดเงินสดย่อยไม่สำเร็จ"));
        setExpenses([]);
        setCanUsePersonalFunds(false);
        setCanManagePettyCash(false);
        setPettyCashBalance(0);
        setPettyCashEntries([]);
      }
    } catch {
      if (requestSeq !== expenseRefreshSeqRef.current) return;
      setExpenseAccessError(posText("เชื่อมต่อเพื่อโหลดสิทธิ์และยอดเงินสดย่อยไม่ได้"));
    }
  }

  function expenseRequestError(data: any): string {
    if (data?.status === "WOULD_OVERDRAW") {
      return data.available == null
        ? posText("จำนวนเงินมากกว่าที่ควรมีในลิ้นชัก — ตรวจตัวเลขอีกครั้ง")
        : posText("เงินในลิ้นชักที่ควรมีอยู่ ฿{v0} — จ่ายมากกว่านี้ไม่ได้", { v0: baht(Number(data.available)) });
    }
    if (data?.status === "IDEMPOTENCY_CONFLICT") return posText("คำขอซ้ำแต่รายละเอียดเปลี่ยน — กรุณากดใหม่อีกครั้ง");
    if (data?.status === "PETTY_CASH_INSUFFICIENT") {
      return posText("เงินสดย่อยคงเหลือ ฿{v0} — จ่ายมากกว่านี้ไม่ได้", { v0: baht(Number(data.available ?? 0)) });
    }
    return data?.error ?? data?.reason ?? posText("บันทึกค่าใช้จ่ายไม่สำเร็จ");
  }

  async function createExpense() {
    if (!cashierId || !pin) { setNotice({ type: "error", text: posText("เลือกผู้ทำรายการและใส่ PIN ก่อน") }); focusCashierOrPin(); return; }
    if (!expenseDescription.trim()) {
      setNotice({ type: "error", text: posText("ใส่รายละเอียด") }); focusLater(expenseDescriptionRef); return;
    }
    if (!expenseAmount) {
      setNotice({ type: "error", text: posText("ใส่จำนวนเงิน") }); focusLater(expenseAmountRef); return;
    }
    const personalFunds = expenseMode === "PERSONAL";
    const pettyCash = expenseMode === "PETTY_CASH";
    const outsideDrawer = personalFunds || pettyCash;
    if (outsideDrawer && !expenseReceiptRef.trim()) {
      setNotice({ type: "error", text: posText("รายการนอกลิ้นชักต้องระบุเลขที่ใบเสร็จหรือหลักฐาน") });
      focusLater(expenseReceiptRefRef);
      return;
    }
    if (!outsideDrawer && (!expenseApproverId || !expenseApproverPin)) {
      setNotice({ type: "error", text: posText("ค่าใช้จ่ายต้องมีหัวหน้าอนุมัติ") });
      if (!expenseApproverId) focusLater(expenseApproverSelectRef);
      else focusLater(expenseApproverPinRef);
      return;
    }
    const signature = JSON.stringify({
      shiftId: session?.shift?.id ?? null,
      kind: outsideDrawer ? "DIRECT" : expenseMode,
      fundingSource: personalFunds ? "PERSONAL" : pettyCash ? "PETTY_CASH" : "DRAWER",
      category: expenseCategory,
      description: expenseDescription.trim(),
      payee: expensePayee.trim() || null,
      amount: Number(expenseAmount),
      receiptRef: expenseReceiptRef.trim() || null,
      cashierUserId: cashierId,
      approverUserId: outsideDrawer ? null : expenseApproverId,
    });
    if (expenseCreateRequestRef.current?.signature !== signature) {
      expenseCreateRequestRef.current = { signature, key: `expense-${crypto.randomUUID()}` };
    }
    setBusy(true);
    try {
      const res = await fetch("/api/pos/expense", {
        method: "POST",
        headers: { ...authHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          action: "create",
          shiftId: session?.shift?.id,
          kind: outsideDrawer ? "DIRECT" : expenseMode,
          fundingSource: personalFunds ? "PERSONAL" : pettyCash ? "PETTY_CASH" : "DRAWER",
          category: expenseCategory,
          description: expenseDescription.trim(),
          payee: expensePayee.trim() || null,
          amount: Number(expenseAmount),
          receiptRef: expenseReceiptRef.trim() || null,
          cashierUserId: cashierId,
          pin,
          approverUserId: outsideDrawer ? null : expenseApproverId,
          approverPin: outsideDrawer ? null : expenseApproverPin,
          idempotencyKey: expenseCreateRequestRef.current.key,
        }),
      });
      const data = await res.json();
      if (!res.ok) { setNotice({ type: "error", text: expenseRequestError(data) }); return; }
      expenseCreateRequestRef.current = null;
      setExpenseDescription(""); setExpensePayee(""); setExpenseAmount(""); setExpenseReceiptRef("");
      setExpenseApproverPin("");
      await Promise.all([refreshExpenses(), refreshCashMoves()]);
      setNotice({
        type: "ok",
        text: personalFunds
          ? posText("บันทึกเงินส่วนตัวแล้ว ฿{v0} — ยอดลิ้นชักไม่เปลี่ยน", { v0: baht(data.expense.actualAmount) })
          : pettyCash
            ? posText("จ่ายจากเงินสดย่อยแล้ว ฿{v0} · คงเหลือ ฿{v1} — ยอดลิ้นชักไม่เปลี่ยน", { v0: baht(data.expense.actualAmount), v1: baht(data.pettyCashAfter) })
          : expenseMode === "DIRECT"
            ? posText("บันทึกค่าใช้จ่ายแล้ว ฿{v0}", { v0: baht(data.expense.actualAmount) })
            : posText("เบิกเงินแล้ว ฿{v0} — ต้องกลับมาปิดยอดก่อนปิดกะ", { v0: baht(data.expense.advancedAmount) }),
      });
    } catch (e: any) {
      setNotice({ type: "error", text: String(e?.message ?? e) });
    } finally {
      setBusy(false);
    }
  }

  async function fundPettyCash() {
    if (!cashierId || !pin) { setNotice({ type: "error", text: posText("เลือกเจ้าของร้านและใส่ PIN ก่อน") }); return; }
    if (!pettyFundAmount) { setNotice({ type: "error", text: posText("เติมจำนวนเงิน") }); focusLater(pettyFundAmountRef); return; }
    if (!pettyFundReason.trim()) { setNotice({ type: "error", text: posText("ระบุเหตุผล") }); focusLater(pettyFundReasonRef); return; }
    if (!pettyFundEvidence.trim()) { setNotice({ type: "error", text: posText("ระบุหลักฐาน") }); focusLater(pettyFundEvidenceRef); return; }
    const signature = JSON.stringify({
      shiftId: session?.shift?.id ?? null,
      source: pettyFundSource,
      amount: Number(pettyFundAmount),
      reason: pettyFundReason.trim(),
      evidenceRef: pettyFundEvidence.trim(),
      cashierUserId: cashierId,
    });
    if (pettyFundRequestRef.current?.signature !== signature) {
      pettyFundRequestRef.current = { signature, key: `petty-fund-${crypto.randomUUID()}` };
    }
    setBusy(true);
    try {
      const res = await fetch("/api/pos/expense", {
        method: "POST",
        headers: { ...authHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          action: "fund",
          source: pettyFundSource,
          amount: Number(pettyFundAmount),
          reason: pettyFundReason.trim(),
          evidenceRef: pettyFundEvidence.trim(),
          cashierUserId: cashierId,
          pin,
          idempotencyKey: pettyFundRequestRef.current.key,
        }),
      });
      const data = await res.json();
      if (!res.ok) { setNotice({ type: "error", text: expenseRequestError(data) }); return; }
      pettyFundRequestRef.current = null;
      setPettyFundAmount(""); setPettyFundReason(""); setPettyFundEvidence("");
      await refreshExpenses();
      setNotice({
        type: "ok",
        text: posText("เติมเงินสดย่อยแล้ว ฿{v0} · คงเหลือ ฿{v1} — ยอดลิ้นชักไม่เปลี่ยน", { v0: baht(data.entry.amount), v1: baht(data.balanceAfter) }),
      });
    } catch (e: any) {
      setNotice({ type: "error", text: String(e?.message ?? e) });
    } finally {
      setBusy(false);
    }
  }

  function openExpenseSettlement(expense: PosExpense) {
    setSettleExpenseId(expense.id);
    setSettleActualAmount(String(expense.advancedAmount));
    setSettleReceiptRef(expense.receiptRef ?? "");
    setSettleApproverPin("");
    expenseSettleRequestRef.current = null;
  }

  async function settleExpense() {
    if (!settleExpenseId || !cashierId || !pin) return;
    if (settleActualAmount === "") { setNotice({ type: "error", text: posText("ใส่ยอดซื้อจริง") }); focusLater(settleActualAmountRef); return; }
    if (!settleApproverId || !settleApproverPin) {
      setNotice({ type: "error", text: posText("การปิดยอดต้องมีหัวหน้าอนุมัติ") });
      if (!settleApproverId) focusLater(settleApproverSelectRef);
      else focusLater(settleApproverPinRef);
      return;
    }
    const signature = JSON.stringify({
      shiftId: session?.shift?.id ?? null,
      expenseId: settleExpenseId,
      actualAmount: Number(settleActualAmount),
      receiptRef: settleReceiptRef.trim() || null,
      cashierUserId: cashierId,
      approverUserId: settleApproverId,
    });
    if (expenseSettleRequestRef.current?.signature !== signature) {
      expenseSettleRequestRef.current = { signature, key: `expense-settle-${crypto.randomUUID()}` };
    }
    setBusy(true);
    try {
      const res = await fetch("/api/pos/expense", {
        method: "POST",
        headers: { ...authHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          action: "settle",
          shiftId: session?.shift?.id,
          expenseId: settleExpenseId,
          actualAmount: Number(settleActualAmount),
          receiptRef: settleReceiptRef.trim() || null,
          cashierUserId: cashierId,
          pin,
          approverUserId: settleApproverId,
          approverPin: settleApproverPin,
          idempotencyKey: expenseSettleRequestRef.current.key,
        }),
      });
      const data = await res.json();
      if (!res.ok) { setNotice({ type: "error", text: expenseRequestError(data) }); return; }
      expenseSettleRequestRef.current = null;
      setSettleExpenseId(null); setSettleActualAmount(""); setSettleReceiptRef(""); setSettleApproverPin("");
      await Promise.all([refreshExpenses(), refreshCashMoves()]);
      const expense = data.expense as PosExpense;
      setNotice({
        type: "ok",
        text: expense.returnedAmount > 0
          ? posText("ปิดยอดแล้ว · ค่าใช้จ่าย ฿{v0} · คืนลิ้นชัก ฿{v1}", { v0: baht(expense.actualAmount ?? 0), v1: baht(expense.returnedAmount) })
          : expense.extraCashOut > 0
            ? posText("ปิดยอดแล้ว · ค่าใช้จ่าย ฿{v0} · จ่ายเพิ่ม ฿{v1}", { v0: baht(expense.actualAmount ?? 0), v1: baht(expense.extraCashOut) })
            : posText("ปิดยอดแล้ว · ค่าใช้จ่าย ฿{v0}", { v0: baht(expense.actualAmount ?? 0) }),
      });
    } catch (e: any) {
      setNotice({ type: "error", text: String(e?.message ?? e) });
    } finally {
      setBusy(false);
    }
  }

  // ---- มัดจำ / ค้างชำระ (9.0) --------------------------------------

  async function refreshDeposits(searchTermOverride?: string) {
    if (!token) return;
    const q = (searchTermOverride ?? depositSearch).trim();
    try {
      const url = q ? `/api/pos/deposit?q=${encodeURIComponent(q)}` : "/api/pos/deposit";
      const res = await fetch(url, { headers: authHeaders, cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        setDeposits(data.deposits ?? []);
        setDepositCandidateOrders(data.candidateOrders ?? []);
        setDepositSearchResults(q ? (data.searchResults ?? []) : []);
        setDepositSearched(Boolean(q));
      }
    } catch { /* รายการโหลดใหม่ได้ ไม่ขัดจังหวะงานขาย */ }
  }

  /**
   * แถวมัดจำหนึ่งใบ — ใช้ทั้งในรายการที่ค้างอยู่และในผลค้นหา เพื่อให้ทั้งสองที่แสดง
   * ข้อมูลชุดเดียวกัน (ก่อนหน้านี้แถวบอกแค่ UUID 8 ตัวกับยอด ชี้ตัวไม่ได้)
   */
  function renderDepositRow(deposit: PosDeposit) {
    // ชื่อที่พิมพ์ไว้ชนะชื่อสมาชิก เพราะมันคือสิ่งที่พนักงานเลือกเขียนเพื่อหาใบนี้
    // (บางทีคนวางมัดจำกับคนที่เป็นสมาชิกไม่ใช่คนเดียวกัน)
    const orderRef = `#${deposit.orderId.slice(0, 8).toUpperCase()}`;
    const named = deposit.customerNote?.trim() || deposit.customerName?.trim() || "";
    const title = named || orderRef;
    const contact = [deposit.customerPhone, deposit.memberNo ? posText("สมาชิก {v0}", { v0: deposit.memberNo }) : null]
      .filter(Boolean).join(" · ");
    const items = deposit.items ?? [];
    const itemText = items.slice(0, 3)
      .map((line) => `${line.qty}× ${line.name}${line.size ? ` (${line.size})` : ""}`)
      .join(" · ");
    // ของถูกจองไว้อีกสาขา — settleDepositSale ตรวจสาขาอยู่แล้วและจะปฏิเสธ
    // ปิดปุ่มไว้ก่อนดีกว่าให้กดแล้วเจอ error ตอนลูกค้ายืนรอ
    const elsewhere = deposit.isOtherLocation === true;
    return (
      <button key={deposit.id} type="button" className="pos-move-row pos-deposit-row"
              aria-pressed={depositOrderId === deposit.orderId}
              disabled={elsewhere}
              title={elsewhere ? posText("มัดจำใบนี้จองของไว้ที่สาขาอื่น ต้องไปทำรายการที่สาขานั้น") : undefined}
              onClick={() => {
                if (elsewhere) return;
                setDepositOrderId(deposit.orderId);
                setDepositAmount(String(deposit.balanceDue));
              }}
              style={{
                width: "100%", textAlign: "left",
                alignItems: "flex-start", opacity: elsewhere ? 0.65 : undefined,
                cursor: elsewhere ? "not-allowed" : undefined,
              }}>
        <span style={{ minWidth: 0 }}>
          <b>{title}</b>
          <span style={{ color: deposit.overdue ? "var(--pos-danger)" : "var(--pos-muted)", marginLeft: 8 }}>
            {deposit.overdue ? posText("เลยกำหนด") : deposit.dueAt ? posText("รับภายใน {v0}", { v0: new Date(deposit.dueAt).toLocaleDateString(posText.locale) }) : posText("ไม่กำหนดวันรับ")}
          </span>
          {elsewhere && (
            <span style={{ color: "var(--pos-danger)", marginLeft: 8, fontSize: 12 }}>
              {posText("อยู่สาขา") + " "}{deposit.locationName || posText("อื่น")} {" " + posText("— ทำรายการที่เครื่องนี้ไม่ได้") + " "}</span>
          )}
          {/* บรรทัดของ "ของ" — คำถามที่เคาน์เตอร์คือใบไหนคือของสองกล่องนั้น
              ตัดที่ 3 รายการแล้วบอกจำนวนที่เหลือ ไม่ใช่ตัดเงียบ ๆ */}
          {items.length > 0 && (
            <span style={{ display: "block", fontSize: 12, color: "var(--pos-muted)", marginTop: 2 }}>
              {itemText}
              {items.length > 3 ? posText(" · อีก {v0} รายการ", { v0: items.length - 3 }) : ""}
            </span>
          )}
          {/* เลขบิลซ้ำกับหัวเรื่องเมื่อไม่มีชื่อ — ไม่ต้องพิมพ์สองรอบ */}
          <span style={{ display: "block", fontSize: 12, color: "var(--pos-muted)", marginTop: 2 }}>
            {[
              named ? orderRef : null,
              contact || null,
              deposit.createdAt
                ? posText("วางมัดจำ {v0}", { v0: new Date(deposit.createdAt).toLocaleString(posText.locale, {
                    day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
                  }) })
                : null,
            ].filter(Boolean).join(" · ")}
          </span>
        </span>
        <span className="pos-num" style={{ whiteSpace: "nowrap" }}>
          {posText("จ่ายแล้ว ฿")}{baht(deposit.depositPaid)} {" " + posText("· ค้าง ฿")}{baht(deposit.balanceDue)}
        </span>
      </button>
    );
  }

  function attemptPins(): AttemptPins {
    return {
      cashierId, pin,
      discount: approvedDiscount,
      pharmacist: pharmacistAuth,
      credit: { userId: creditApproverId, pin: creditApproverPin },
    };
  }

  /** The server compares who sold and who approved, so the same people must confirm a retry. */
  function askForAttemptPerson(body: PosAttemptBody): boolean {
    const missing = missingAttemptPerson(body, attemptPins());
    if (!missing) return false;
    const person = [...(session?.cashiers ?? []), ...(session?.approvers ?? [])].find((item) => item.id === missing.userId);
    setNotice({ type: "error", text: posText("รายการเดิมต้องให้ {v0} คนเดิมใส่ PIN ก่อนจึงตรวจต่อได้", { v0: person?.name ?? posText("พนักงาน") }) });
    if (missing.role === "discount") setDiscountOpen(true);
    else if (missing.role === "pharmacist") setPharmacistAuthOffer({ status: "PHARMACY_REVIEW_REQUIRED", sku: null });
    else if (missing.role === "credit") setCreditApproverOpen(true);
    else focusCashierOrPin();
    return true;
  }

  /** Ask what the earlier request became. Works for any cashier and after the shift has changed. */
  async function lookUpAttempt(body: PosAttemptBody): Promise<{ status: string; data: any; error: string | null }> {
    const res = await fetch("/api/pos/sale/recover", {
      method: "POST",
      headers: { ...authHeaders, "content-type": "application/json" },
      body: JSON.stringify({
        cashierUserId: cashierId, pin, idempotencyKey: body.idempotencyKey, pickupQueue: body.pickupQueue === true,
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || typeof data?.status !== "string") {
      return { status: "UNKNOWN", data, error: data?.error ?? posText("ยังตรวจผลรายการเดิมไม่ได้ กรุณาลองอีกครั้ง") };
    }
    return { status: data.status, data, error: null };
  }

  async function createDepositFromCart() {
    if (!session?.shift || cart.length === 0 || !cashierId || !pin || busy || hasPendingSale) return;
    if (openItems.length > 0) {
      setNotice({ type: "error", text: posText("บิลมัดจำไม่รองรับสินค้าชั่วคราว — ปิดหรือลบรายการชั่วคราวก่อน") });
      return;
    }
    // เหมือนหน้าขาย: เภสัชกรอนุมัติที่เครื่องแล้วไม่ต้องรอคิว (9.29)
    if (pharmacyReviewLink && pharmacyReviewLink.status !== "APPROVED" && !pharmacistAuth) {
      setNotice({ type: "error", text: posText("รอเภสัชกรอนุมัติเคส {v0} ก่อนสร้างบิลมัดจำ", { v0: pharmacyReviewLink.caseCode }) });
      return;
    }
    const amount = Math.round(Number(cartDepositAmount) * 100) / 100;
    if (!Number.isFinite(amount) || amount <= 0) {
      setNotice({ type: "error", text: posText("ระบุยอดมัดจำให้ถูกต้อง") });
      return;
    }
    if (!hasPendingDepositSale && amount >= amountDue) {
      setNotice({ type: "error", text: posText("ยอดมัดจำต้องน้อยกว่ายอดบิล ถ้ารับเต็มยอดให้ใช้ปุ่มชำระเงินในหน้าขาย") });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const savedAttempt = (() => {
        if (!hasPendingDepositSale) return null;
        try { return JSON.parse(window.localStorage.getItem(PENDING_DEPOSIT_SALE_KEY) ?? "null"); } catch { return null; }
      })();
      const releaseAttempt = () => {
        window.localStorage.removeItem(PENDING_DEPOSIT_SALE_KEY);
        setHasPendingDepositSale(false);
      };
      let data: any = null;
      if (savedAttempt?.body) {
        const earlier = await lookUpAttempt(savedAttempt.body);
        if (earlier.error) { setNotice({ type: "error", text: earlier.error }); return; }
        if (earlier.status === "DEPOSIT_TAKEN") data = earlier.data;
        else if (savedAttempt.body.shiftId !== session.shift.id) {
          // Paid but not finished: keep the key until a manager completes or cancels that order.
          const unpaid = earlier.status === "NONE" || earlier.data?.orderStatus === "PENDING";
          if (unpaid) releaseAttempt();
          setNotice({ type: "error", text: unpaid
            ? posText("รายการจากกะก่อนยังไม่ได้บันทึกรับเงิน ตรวจรายการในตะกร้าแล้วทำรายการใหม่")
            : posText("บิล #{v0} จากกะก่อนรับเงินแล้วแต่ยังปิดไม่เสร็จ ห้ามรับเงินซ้ำ ให้ผู้จัดการตรวจออร์เดอร์นี้", { v0: String(earlier.data?.orderId ?? "").slice(0, 8).toUpperCase() }) });
          return;
        } else if (askForAttemptPerson(savedAttempt.body)) return;
      }
      if (!savedAttempt?.body && await refreshCartPricingBeforePay()) return;

      const needsDiscountPreview = Boolean(member || pointsToRedeem || couponCode.trim() || approvedDiscount);
      if (!savedAttempt?.body && needsDiscountPreview && (
        !memberPreview
        || memberPreviewAppliedKey !== memberPreviewRequestKey
        || Math.abs(Number(memberPreview.subtotal) - total) > 0.001
      )) {
        setNotice({ type: "error", text: posText("รอระบบตรวจราคาสมาชิก คูปอง และแต้มล่าสุดก่อนรับมัดจำ") });
        return;
      }
      const body = savedAttempt?.body
        ? repeatAttemptBody(savedAttempt.body, attemptPins())
        : {
            mode: "DEPOSIT",
            shiftId: session.shift.id,
            cashierUserId: cashierId,
            pin,
            idempotencyKey: `deposit-cart-${session.device.code}-${session.shift.id.slice(0, 8)}-${crypto.randomUUID()}`,
            customerId: member?.customerId ?? null,
            depositCustomerNote: cartDepositNote.trim() || null,
            // input[type=date] ให้ "YYYY-MM-DD" = เที่ยงคืนตามโซนเวลาเครื่อง ซึ่งคือวันที่
            // พนักงานเลือกจริง · ปล่อยว่างได้ (ร้านที่ไม่นัดวันรับ)
            depositDueAt: cartDepositDueAt.trim() || null,
            pointsToRedeem: memberPreview?.pointsUsed ?? 0,
            couponCode: couponCode.trim() || null,
            manualDiscount: approvedDiscount?.amount ?? 0,
            discountReason: approvedDiscount?.reason ?? null,
            discountApproverUserId: approvedDiscount?.approverId ?? null,
            discountApproverPin: approvedDiscount?.approverPin ?? null,
            pharmacistAuthorizerUserId: pharmacistAuth?.userId ?? null,
            pharmacistAuthorizerPin: pharmacistAuth?.pin ?? null,
            pharmacistAuthorizationNote: pharmacistAuth?.note || null,
            pharmacyReviewAssessmentId: pharmacyReviewLink?.status !== "APPROVED"
              ? pharmacyReviewLink?.assessmentId ?? null
              : null,
            pharmacyApprovedAssessmentId: pharmacyReviewLink?.status === "APPROVED"
              ? pharmacyReviewLink.assessmentId
              : null,
            lines: cart.map((line) => ({
              sku: line.sku,
              size: line.size,
              packQty: line.packQty,
              packCode: line.packCode,
              scaleBarcode: line.scaleBarcode ?? null,
              modifierCodes: line.modifierCodes ?? [],
            })),
            extraLines: extraLines
              .map((line) => ({ label: line.label.trim(), unitAmount: Number(line.unitAmount) }))
              .filter((line) => line.label && Number.isFinite(line.unitAmount) && line.unitAmount > 0),
            payments: [{
              method: cartDepositMethod,
              amount,
              cashTendered: cartDepositMethod === "CASH" ? amount : null,
            }],
          };

      if (!data) {
        window.localStorage.setItem(
          PENDING_DEPOSIT_SALE_KEY,
          JSON.stringify({ body: storableAttemptBody(body), cart: buildParkedCartSnapshot(), pharmacyReviewLink })
        );
        setHasPendingDepositSale(true);

        const res = await fetch("/api/pos/sale", {
          method: "POST",
          headers: { ...authHeaders, "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        const rawBody = await res.text();
        try { data = rawBody ? JSON.parse(rawBody) : null; } catch {}
        if (data == null) throw new Error(posText("เซิร์ฟเวอร์ตอบกลับไม่ครบ (HTTP {v0})", { v0: res.status }));
        if (data.status !== "DEPOSIT_TAKEN") {
          const refused = refusedAttempt({ status: data.status, httpStatus: res.status, repeated: Boolean(savedAttempt?.body) });
          const earlier = refused === "ASK" ? await lookUpAttempt(body) : null;
          if (earlier?.status === "DEPOSIT_TAKEN") data = earlier.data;
          else if (refused === "RELEASE" || earlier?.status === "NONE") releaseAttempt();
        }
      }

      if (data.status === "DEPOSIT_TAKEN") {
        const orderRef = String(data.orderId ?? "").slice(0, 8).toUpperCase();
        setDepositOrderId(data.orderId ?? "");
        setCartDepositAmount("");
        setCartDepositNote("");
        setCartDepositDueAt("");
        // ล้างช่องของกลุ่มบิลด้วย: select เพิ่งถูกชี้ไปที่บิลใหม่โดยโค้ด ซึ่งไม่ผ่าน
        // onChange จึงไม่มีใครเติมยอดค้างของบิลนั้นให้ ปล่อยค่าเดิมค้างไว้ = ยอดของ
        // บิลก่อนหน้านั่งรออยู่ในช่องที่ตอนนี้ผูกกับบิลใหม่แล้ว
        setDepositAmount("");
        setCart([]);
        clearBillCustomerState();
        releaseAttempt();
        setNotice({
          type: "ok",
          text: posText("สร้างบิล #{v0} และรับมัดจำ ฿{v1} แล้ว{v2}", { v0: orderRef, v1: baht(Number(data.deposit?.depositPaid ?? amount)), v2: data.replayed ? posText(" (รายการเดิม ไม่ได้รับเงินซ้ำ)") : "" }),
        });
        void refreshDeposits();
        return;
      }

      notePharmacyBlock(data);
      setNotice({ type: "error", text: data?.reason ?? describeFailure(data) });
    } catch {
      setNotice({
        type: "error",
        text: posText("ยังยืนยันผลบิลมัดจำไม่ได้ — ตรวจบิลล่าสุดก่อน หากไม่พบจึงกด “สร้างบิล + รับมัดจำ” อีกครั้ง ระบบจะใช้คำขอเดิม"),
      });
    } finally {
      setBusy(false);
    }
  }

  async function doDepositAction(action: "take" | "add" | "settle" | "close") {
    if (action === "settle" && openItems.length > 0) {
      setNotice({ type: "error", text: posText("บิลมัดจำไม่รองรับสินค้าชั่วคราว — ปิดหรือลบรายการชั่วคราวก่อน") });
      return;
    }
    if (!cashierId || !pin) { setNotice({ type: "error", text: posText("เลือกพนักงานและใส่ PIN ก่อน") }); focusCashierOrPin(); return; }
    if (!depositOrderId.trim()) { setNotice({ type: "error", text: posText("เลือกบิลที่ต้องการทำรายการมัดจำ") }); return; }
    const amount = Number(depositAmount);
    if (action !== "close" && (!Number.isFinite(amount) || amount <= 0)) {
      setNotice({ type: "error", text: posText("ระบุจำนวนเงินให้ถูกต้อง") }); return;
    }
    if (action === "close" && !depositReason.trim()) {
      setNotice({ type: "error", text: posText("ระบุเหตุผลที่ปิดมัดจำ") }); return;
    }
    setBusy(true);
    try {
      const signature = JSON.stringify({ action, orderId: depositOrderId.trim(), amount, method: depositMethod });
      if (depositRequestRef.current?.signature !== signature) {
        depositRequestRef.current = {
          signature,
          key: `deposit-${action}-${depositOrderId}-${crypto.randomUUID()}`,
        };
      }
      const requestKey = depositRequestRef.current.key;
      const res = await fetch("/api/pos/deposit", {
        method: "POST",
        headers: { ...authHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          action,
          orderId: depositOrderId.trim(),
          cashierUserId: cashierId,
          pin,
          amount,
          method: depositMethod,
          payments: action === "settle" ? [{
            method: depositMethod,
            amount,
            cashTendered: depositMethod === "CASH" ? amount : null,
          }] : undefined,
          // ถ้าบิลมัดจำมีสินค้าที่ติดตาม serial พนักงานยิงของจริงใส่ตะกร้า
          // ก่อน settle แล้ว server เทียบจำนวนกับ order item จากฐานข้อมูลอีกชั้น
          lines: action === "settle" ? cart.map((line) => ({
            sku: line.sku,
            size: line.size,
            serials: line.serials?.length ? line.serials : undefined,
          })) : undefined,
          outcome: depositOutcome,
          cashRefundFrom: depositCashFrom,
          reason: depositReason.trim(),
          idempotencyKey: requestKey,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({ type: "error", text: data.error ?? data.reason ?? posText("ทำรายการมัดจำไม่สำเร็จ ({v0})", { v0: data.status ?? res.status }) });
        return;
      }
      setNotice({
        type: "ok",
        text: action === "settle" ? posText("รับยอดคงเหลือและปิดการขายแล้ว")
          : action === "close" ? posText("ปิดมัดจำเป็น {v0} แล้ว", { v0: depositOutcome === "FORFEITED" ? posText("ยึดมัดจำ") : posText("คืนมัดจำ") })
          : action === "take" ? posText("รับมัดจำแล้ว") : posText("รับเงินมัดจำเพิ่มแล้ว"),
        ...(action === "close" && Number(data.cashOutRecorded) > 0
          ? { text: posText("ปิดมัดจำแล้ว · หยิบเงินสด {v0} บาทจากลิ้นชักคืนลูกค้า ระบบลงเงินออกของกะนี้ให้แล้ว", { v0: Number(data.cashOutRecorded).toFixed(2) }) }
          : action === "close" && Number(data.refundableCash) > 0
          ? { text: posText("ปิดมัดจำแล้ว · ต้องคืนลูกค้า {v0} บาทโดยไม่ใช้เงินในลิ้นชัก", { v0: Number(data.refundableCash).toFixed(2) }) }
          : {}),
      });
      setDepositAmount("");
      setDepositReason("");
      setDepositCashFrom("DRAWER");
      if (action === "settle") {
        // ตะกร้านี้ใช้ยืนยันของจริง/serial ที่ส่งมอบให้บิลมัดจำแล้ว
        // เก็บไว้ต่อจะเสี่ยงกดขายซ้ำเป็นบิลใหม่โดยไม่ตั้งใจ
        setCart([]);
        clearBillCustomerState();
      }
      depositRequestRef.current = null;
      void refreshDeposits();
    } catch (e: any) {
      setNotice({ type: "error", text: String(e?.message ?? e) });
    } finally {
      setBusy(false);
    }
  }

  // ---- ยกเลิกบิล (7.97) ----------------------------------------------

  async function doVoidSale(orderId: string) {
    if (!confirmDiscardBlindReturnDraft(posText("ยกเลิกบิลนี้"))) return;
    if (!cashierId || !pin) { setNotice({ type: "error", text: posText("เลือกผู้ขายและใส่ PIN ก่อน") }); focusCashierOrPin(); return; }
    if (!voidReason.trim()) { setNotice({ type: "error", text: posText("ต้องระบุเหตุผลที่ยกเลิก") }); focusLater(voidReasonRef); return; }
    if (!voidApproverId || !voidApproverPin) {
      setNotice({ type: "error", text: posText("ยกเลิกบิลต้องมีหัวหน้าอนุมัติ") });
      if (!voidApproverId) focusLater(voidApproverSelectRef); else focusLater(voidApproverPinRef);
      return;
    }
    try {
      const res = await fetch("/api/pos/void", {
        method: "POST",
        headers: { ...authHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          orderId, reason: voidReason.trim(),
          cashierUserId: cashierId, pin,
          approverUserId: voidApproverId, approverPin: voidApproverPin,
          idempotencyKey: `void-${orderId}`,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({ type: "error", text:
          data.status === "SHIFT_CLOSED" ? posText("บิลนี้อยู่ในกะที่ปิดไปแล้ว — ต้องทำเป็นการคืนสินค้าแทน")
          : data.status === "ALREADY_RETURNED" ? posText("บิลนี้เคยคืนสินค้าไปแล้ว — เดินทางการคืนให้จบแทน")
          : data.error ?? data.reason ?? posText("ยกเลิกไม่สำเร็จ") });
        return;
      }
      setVoidTarget(null); setVoidReason(""); setVoidApproverPin("");
      void refreshReturnState();
      setNotice({ type: "ok", text: Number(data.pendingRefundAmount ?? 0) > 0
        ? posText("ยกเลิกบิลแล้ว · ยังไม่ได้คืนเงิน ฿{v0} · คืนเงินให้ลูกค้าก่อน แล้วกดยืนยันที่แท็บคืน", { v0: baht(Number(data.pendingRefundAmount)) })
        : posText("ยกเลิกบิลแล้ว · คืนเงิน ฿{v0}", { v0: baht(data.refundAmount) }) });
    } catch (e: any) {
      setNotice({ type: "error", text: String(e?.message ?? e) });
    }
  }

  // ---- ส่งสำเนาใบเสร็จ (8.6) -----------------------------------------
  // ไม่สร้างเอกสารภาษีใบใหม่ — อ่านตัวเลขจากใบกำกับที่ออกไปแล้ว
  // ส่งไม่สำเร็จไม่กระทบการขายที่จบไปแล้ว จอแค่บอกว่าส่งไม่ได้
  async function doSendReceipt(orderId: string, channel: "email" | "line") {
    if (!cashierId || !pin) { setNotice({ type: "error", text: posText("เลือกพนักงานและใส่ PIN ก่อน") }); focusCashierOrPin(); return; }
    setSendingReceipt(true);
    try {
      const res = await fetch("/api/pos/send-receipt", {
        method: "POST",
        headers: { ...authHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          orderId, channel, cashierUserId: cashierId, pin,
          to: channel === "email" && receiptToDraft.orderId === orderId ? receiptToDraft.to.trim() || null : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({ type: "error", text: data.reason ?? data.error ?? posText("ส่งไม่สำเร็จ") });
        return;
      }
      setReceiptToDraft({ orderId: "", to: "" });
      setNotice({ type: "ok", text: posText("ส่งใบเสร็จไปที่ {v0} แล้ว", { v0: data.to }) });
    } catch (e: any) {
      setNotice({ type: "error", text: String(e?.message ?? e) });
    } finally {
      setSendingReceipt(false);
    }
  }

  // ---- คืนไม่มีใบเสร็จ (8.2) -----------------------------------------
  // ใช้ตะกร้าปัจจุบันเป็นรายการของที่ลูกค้าเอามาคืน — พนักงานยิงของที่ถืออยู่ตามปกติ
  // ไม่ต้องมีจอกรอกแยก · ราคาที่คืนใช้ราคาป้ายวันนี้ ซึ่ง server บังคับเป็นเพดานอีกชั้น
  async function doBlindReturn() {
    if (cart.length === 0) { setNotice({ type: "error", text: posText("ยิงของที่ลูกค้าเอามาคืนใส่ตะกร้าก่อน") }); return; }
    if (!cashierId || !pin) { setNotice({ type: "error", text: posText("เลือกพนักงานและใส่ PIN ก่อน") }); focusCashierOrPin(); return; }
    if (!blindReason.trim()) { setNotice({ type: "error", text: posText("ต้องระบุเหตุผล") }); focusLater(blindReasonRef); return; }
    if (!blindApproverId || !blindApproverPin) {
      setNotice({ type: "error", text: posText("ต้องมีหัวหน้าอนุมัติ") });
      if (!blindApproverId) focusLater(blindApproverSelectRef); else focusLater(blindApproverPinRef);
      return;
    }
    try {
      // กะไม่อยู่ในลายเซ็น: กดซ้ำหลังเปลี่ยนกะยังเป็นการคืนรายการเดิม ต้องใช้คีย์เดิม
      const request = {
        cashierUserId: cashierId,
        approverUserId: blindApproverId,
        reason: blindReason.trim(),
        customerId: member?.customerId ?? null,
        lines: cart.map((line) => ({
          sku: line.sku, size: line.size,
          qty: line.packQty * line.baseQty, unitRefund: line.basePrice,
        })),
      };
      const signature = JSON.stringify(request);
      let attempt = blindReturnRequestRef.current[cashierId];
      const resendsEarlier = Boolean(attempt?.unanswered && attempt.signature !== signature);
      if (resendsEarlier && !window.confirm(posText("คำขอครั้งก่อนอาจบันทึกแล้ว การกดต่อจะส่งรายการเดิมและคีย์เดิมเพื่อตรวจผล ไม่ใช้จำนวนหรือเหตุผลที่เพิ่งแก้"))) return;
      if (!attempt || (!attempt.unanswered && attempt.signature !== signature)) {
        attempt = { signature, key: `blind-${crypto.randomUUID()}`, body: request, unanswered: false };
        blindReturnRequestRef.current[cashierId] = attempt;
      }
      const wasUnanswered = attempt.unanswered;
      attempt.unanswered = true; // until a definite answer below
      const res = await fetch("/api/pos/blind-return", {
        method: "POST",
        headers: { ...authHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          ...attempt.body, pin, approverPin: blindApproverPin,
          // UUID นี้คงเดิมเฉพาะ retry ของ attempt เดียวกัน รายการใหม่ที่ตะกร้าเหมือนกัน
          // ต้องได้ UUID ใหม่ ไม่งั้นลูกค้าคนถัดไปจะ replay รายการของคนก่อน
          idempotencyKey: attempt.key,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        // A service status answers this very request. A wrong PIN or a server error does not say
        // whether an earlier attempt was saved, so that one stays open.
        if (typeof data.status === "string") delete blindReturnRequestRef.current[cashierId];
        else if (res.status < 500) attempt.unanswered = wasUnanswered;
        setNotice({ type: "error", text:
          data.status === "PRICE_TOO_HIGH" ? posText("{v0}: คืนได้ไม่เกินชิ้นละ ฿{v1}", { v0: data.sku, v1: baht(data.maxUnitRefund) })
          : data.status === "NOT_ENOUGH_CASH" ? (data.available == null
              ? posText("เงินในลิ้นชักไม่พอจ่ายคืน")
              : posText("เงินในลิ้นชักมี ฿{v0} จ่ายคืนไม่พอ", { v0: baht(data.available) }))
          : data.error ?? data.reason ?? posText("คืนไม่สำเร็จ") });
        return;
      }
      delete blindReturnRequestRef.current[cashierId];
      if (resendsEarlier) {
        // The items on screen were not sent; keep them for the cashier to check.
        setNotice({ type: "ok", text: `${posText("รายการครั้งก่อนบันทึกแล้ว")} · ฿${baht(data.refundAmount)} · ${posText("รายการที่เพิ่งแก้ยังไม่ได้ส่ง ตรวจสอบก่อนทำรายการใหม่")}` });
        return;
      }
      setCart([]);
      clearBillCustomerState();
      resetBlindReturnState();
      setNotice({
        type: "ok",
        text: data.replayed
          ? posText("รายการนี้บันทึกไว้แล้ว (ไม่ได้จ่ายเงินซ้ำ)")
          : posText("คืนแล้ว · จ่ายเงินสด ฿{v0}", { v0: baht(data.refundAmount) }),
      });
    } catch (e: any) {
      setNotice({ type: "error", text: String(e?.message ?? e) });
    }
  }

  // ---- เปิดลิ้นชักโดยไม่ขาย (8.0) ------------------------------------
  // ปุ่มนี้ "ไม่ได้" เปิดลิ้นชักด้วยตัวเอง — มันบันทึกว่ามีการเปิด แล้วสั่งเปิดผ่าน
  // ESC/POS ถ้าต่อเครื่องพิมพ์ไว้ · ต่อให้สั่งไม่ได้ บันทึกก็ต้องเกิด เพราะพนักงาน
  // จะเปิดด้วยคันโยกใต้ลิ้นชักอยู่ดี และเราต้องการร่องรอยมากกว่าต้องการการควบคุม
  async function doNoSale() {
    if (!cashierId || !pin) { setNotice({ type: "error", text: posText("เลือกพนักงานและใส่ PIN ก่อน") }); focusCashierOrPin(); return; }
    if (!noSaleReason.trim()) {
      setNotice({ type: "error", text: posText("ต้องระบุเหตุผลที่เปิดลิ้นชัก") });
      focusLater(noSaleReasonRef);
      return;
    }
    try {
      const res = await fetch("/api/pos/no-sale", {
        method: "POST",
        headers: { ...authHeaders, "content-type": "application/json" },
        body: JSON.stringify({ cashierUserId: cashierId, pin, reason: noSaleReason.trim() }),
      });
      const data = await res.json();
      if (!res.ok) { setNotice({ type: "error", text: data.error ?? data.reason ?? posText("บันทึกไม่สำเร็จ") }); return; }
      setNoSaleReason("");
      // สั่งเปิดลิ้นชักจริงถ้าต่อเครื่องพิมพ์ไว้ · ล้มได้ไม่กระทบบันทึกที่ลงไปแล้ว
      try { await openCashDrawer(); } catch { /* ไม่มีเครื่องพิมพ์ = เปิดมือเอา */ }
      setNotice({ type: "ok", text: posText("บันทึกการเปิดลิ้นชักแล้ว") });
    } catch (e: any) {
      setNotice({ type: "error", text: String(e?.message ?? e) });
    }
  }

  // ---- สรุปกะ X/Z (7.97) ---------------------------------------------

  async function loadShiftReport(shiftId?: string) {
    if (!cashierId || !pin) { setNotice({ type: "error", text: posText("เลือกพนักงานและใส่ PIN ก่อน") }); focusCashierOrPin(); return; }
    try {
      const qs = new URLSearchParams({ cashierUserId: cashierId });
      if (shiftId) qs.set("shiftId", shiftId);
      const res = await fetch(`/api/pos/shift-report?${qs}`, { headers: { ...authHeaders, "x-pos-cashier-pin": pin } });
      const data = await res.json();
      if (!res.ok) { setNotice({ type: "error", text: data.error ?? posText("ดูสรุปกะไม่ได้") }); return; }
      setShiftReport(data.report);
    } catch (e: any) {
      setNotice({ type: "error", text: String(e?.message ?? e) });
    }
  }

  async function loadShiftHistory() {
    if (!cashierId || !pin) { setNotice({ type: "error", text: posText("เลือกพนักงานและใส่ PIN ก่อน") }); focusCashierOrPin(); return; }
    try {
      const res = await fetch("/api/pos/shifts", {
        method: "POST",
        headers: authHeaders,
        cache: "no-store",
        body: JSON.stringify({ cashierUserId: cashierId, pin }),
      });
      const data = await res.json();
      if (!res.ok) { setNotice({ type: "error", text: data.error ?? posText("ดูประวัติกะไม่ได้") }); return; }
      setShiftHistory(Array.isArray(data.shifts) ? data.shifts : []);
      setShiftHistoryLoaded(true);
    } catch (e: any) {
      setNotice({ type: "error", text: String(e?.message ?? e) });
    }
  }

  async function downloadShiftReport(shiftId?: string) {
    if (!cashierId || !pin || shiftExportBusy) {
      if (!cashierId || !pin) { setNotice({ type: "error", text: posText("เลือกพนักงานและใส่ PIN ก่อน") }); focusCashierOrPin(); }
      return;
    }
    setShiftExportBusy(true);
    try {
      const res = await fetch("/api/pos/shift-report/export", {
        method: "POST",
        headers: authHeaders,
        cache: "no-store",
        body: JSON.stringify({ cashierUserId: cashierId, pin, shiftId }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setNotice({ type: "error", text: data.error ?? posText("ดาวน์โหลดรายละเอียดกะไม่ได้") });
        return;
      }
      const blob = await res.blob();
      const disposition = res.headers.get("content-disposition") ?? "";
      const filename = disposition.match(/filename="([^"]+)"/)?.[1] ?? `pos-shift-${shiftId ?? "current"}.xlsx`;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      setNotice({ type: "ok", text: posText("ดาวน์โหลดรายละเอียดกะแล้ว") });
    } catch (e: any) {
      setNotice({ type: "error", text: String(e?.message ?? e) });
    } finally {
      setShiftExportBusy(false);
    }
  }

  /**
   * รับส่วนลดมือเข้าบิล — ตรวจแค่รูปแบบที่จอ ส่วนสิทธิ์/PIN/เพดานตรวจจริงที่ server
   * ตอนกดรับเงิน จอไม่ยิง API ตรงนี้เพราะการอนุมัติต้องผูกกับบิลใบที่ขายจริง
   * ไม่ใช่ token ลอย ๆ ที่เอาไปใช้กับบิลอื่นได้
   */
  function applyManualDiscount() {
    const amount = Math.round(Number(discountDraft) * 100) / 100;
    if (!Number.isFinite(amount) || amount <= 0) { setDiscountError(posText("จำนวนเงินไม่ถูกต้อง")); focusLater(discountAmountRef); return; }
    if (amount > total) { setDiscountError(posText("ส่วนลดเกินยอดสินค้า")); focusLater(discountAmountRef); return; }
    if (!discountReasonDraft.trim()) { setDiscountError(posText("ต้องระบุเหตุผล")); focusLater(discountReasonRef); return; }
    if (!discountApproverId) { setDiscountError(posText("เลือกผู้อนุมัติก่อน")); focusLater(discountApproverSelectRef); return; }
    if (!discountApproverPin) { setDiscountError(posText("ใส่ PIN ผู้อนุมัติ")); focusLater(discountApproverPinRef); return; }
    const approver = (session?.cashiers ?? []).find((c) => c.id === discountApproverId);
    setApprovedDiscount({
      amount,
      reason: discountReasonDraft.trim(),
      approverId: discountApproverId,
      approverPin: discountApproverPin,
      approverName: approver?.name ?? approver?.email ?? "—",
    });
    setDiscountOpen(false);
    setDiscountError(null);
  }

  /**
   * เภสัชกรกด PIN อนุมัติจ่ายยาของบิลใบนี้ (9.29)
   *
   * จอไม่ยิง API ตรงนี้โดยตั้งใจ — เหตุผลเดียวกับส่วนลดมือ: การอนุมัติต้องผูกกับบิล
   * ใบที่ขายจริงในทรานแซกชันเดียวกัน ไม่ใช่ token ลอย ๆ ที่เอาไปใช้กับบิลอื่นได้
   * สิทธิ์/ใบอนุญาต/PIN ตรวจจริงที่ server ตอนกดรับเงิน
   */
  function applyPharmacistAuthorization() {
    if (!pharmacistAuthId) { setPharmacistAuthError(posText("เลือกเภสัชกรก่อน")); focusLater(pharmacistAuthSelectRef); return; }
    const isSelf = pharmacistAuthId === cashierId;
    const usedPin = isSelf ? pin : pharmacistAuthPin;
    if (!usedPin) {
      setPharmacistAuthError(isSelf ? posText("ใส่ PIN ของตัวเองที่ช่องด้านบน") : posText("ใส่ PIN ของเภสัชกร"));
      focusLater(isSelf ? pinRef : pharmacistAuthPinRef);
      return;
    }
    const who = (session?.cashiers ?? []).find((c) => c.id === pharmacistAuthId);
    if (who && !who.isPharmacist) {
      setPharmacistAuthError(posText("คนนี้ไม่ได้บันทึกว่าเป็นเภสัชกรผู้มีใบอนุญาต"));
      return;
    }
    setPharmacistAuth({
      userId: pharmacistAuthId,
      pin: usedPin,
      name: who?.name ?? who?.email ?? posText("เภสัชกร"),
      note: pharmacistAuthNote.trim(),
    });
    setPharmacistAuthPin("");
    setPharmacistAuthError(null);
  }

  // บัญชีเครดิตตามลูกค้าที่ผูกกับบิล (9.30) — ปลดลูกค้าออกแล้วต้องล้างทันที
  // ไม่ใช่ค้างไว้ให้บิลถัดไปเห็นวงเงินของคนก่อน
  useEffect(() => {
    const customerId = member?.customerId;
    if (!customerId) { setArAccount(null); return; }
    void loadArAccount(customerId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [member?.customerId, cashierId, pin]);

  /** ปรับจำนวนแต้มเป็นก้าวละ 1 หน่วยแลก — เศษแต้มไม่แปลงเป็นส่วนลดอยู่แล้ว */
  function stepPoints(direction: 1 | -1) {
    if (!member) return;
    const step = redeemPointsPerUnit;
    // normalize ค่าค้างจากเวอร์ชันเดิมก่อนขยับ เพื่อไม่พาเศษแต้มไปกับปุ่ม +/-
    const cur = maxWholeRedeemPoints(Number(pointsToRedeem) || 0, step);
    const next = Math.max(0, Math.min(maxRedeemPoints, cur + direction * step));
    setPointsToRedeem(next === 0 ? "" : String(next));
  }

  function normalizeTypedPoints() {
    const typed = Math.max(0, Math.floor(Number(pointsToRedeem) || 0));
    const normalized = Math.min(maxRedeemPoints, maxWholeRedeemPoints(typed, redeemPointsPerUnit));
    setPointsToRedeem(normalized > 0 ? String(normalized) : "");
  }

  /**
   * จอแสดงผลฝั่งลูกค้า (8.6) — ส่งสถานะตะกร้าไปหน้าต่างที่สอง
   *
   * BroadcastChannel ไม่ใช่ WebSocket โดยตั้งใจ: จอที่สองคือหน้าต่างของเบราว์เซอร์
   * ตัวเดียวกันบนเครื่องเดียวกัน (ต่อ HDMI) ข้อความจึงไม่ต้องวิ่งผ่านเซิร์ฟเวอร์เลย
   * — ยอดบนจอลูกค้าไม่มีทางค้างเพราะเน็ตร้านหลุด ซึ่งเป็นตอนที่ค้างแล้วแย่ที่สุด
   *
   * เปิด/ปิดจอลูกค้าไม่ต้องตั้งค่าอะไร: ถ้าไม่มีใครฟัง postMessage ก็ไม่มีผลอะไร
   */
  const displayChannel = useRef<BroadcastChannel | null>(null);
  const displayPayload = useRef<CustomerDisplayPayload | null>(null);
  useEffect(() => {
    if (suppressCustomerDisplay || typeof BroadcastChannel === "undefined") return;
    const ch = new BroadcastChannel(CUSTOMER_DISPLAY_CHANNEL);
    displayChannel.current = ch;
    ch.onmessage = (event) => {
      if (event.data?.type === "hello" && displayPayload.current) {
        ch.postMessage(displayPayload.current);
      }
    };
    return () => { ch.close(); displayChannel.current = null; };
  }, [suppressCustomerDisplay]);

  // บิลพักโหลดตอนเข้าแท็บขาย · เงินลิ้นชัก/ค่าใช้จ่ายตอนเข้าแท็บกะ · มัดจำตอนเข้าแท็บมัดจำ
  // โหลดตามแท็บ ไม่ใช่ polling — จอนี้เปิดค้างทั้งวัน การ poll ทุกสองสามวินาที
  // ตลอดกะคือ request หลายพันครั้งต่อวันต่อเครื่องเพื่อข้อมูลที่เปลี่ยนวันละไม่กี่ครั้ง
  useEffect(() => {
    if (tab === "incoming") void refreshIncomingOrders();
    if (!token || !session?.shift) return;
    if (tab === "sell") void refreshParked();
    if (tab === "shift") {
      void refreshCashMoves();
      void refreshExpenses();
    }
    if (tab === "deposits") void refreshDeposits();
  }, [token, tab, session?.shift?.id]);

  useEffect(() => {
    if (!embedded || refreshSignal === handledRefreshSignal.current) return;
    handledRefreshSignal.current = refreshSignal;
    // Refresh only the authoritative sources for the workspace that is currently visible. Drafts,
    // scanned cart lines and approval/idempotency state stay mounted and are never discarded by a
    // data refresh. The Desktop shell has already refreshed its own catalog and session summary.
    void loadSession();
    if (tab === "incoming") void refreshIncomingOrders();
    if (!token || !session?.shift) return;
    if (tab === "sell") void refreshParked();
    if (tab === "shift") {
      void refreshCashMoves();
      void refreshExpenses();
    }
    if (tab === "deposits") void refreshDeposits();
  }, [embedded, refreshSignal]);

  // แท็บที่ถูกซ่อนไปตามประเภทร้านต้องไม่ค้างเป็นแท็บที่เปิดอยู่ (เช่น ตัวที่จำไว้จากกะก่อน)
  // อ่านจากลิสต์เดียวกับที่แถบเมนูใช้ — สองลิสต์คือสองกติกาที่ drift กันได้
  useEffect(() => {
    if (!session) return;
    if (!visiblePosTabs.some((item) => item.key === tab)) setTab("sell");
  }, [session, tab, visiblePosTabs]);

  // ⚠️ ของเดิมดึงเฉพาะตอนเปิดแท็บ "ออร์เดอร์เข้า" อยู่ — แคชเชียร์ที่ยืนขายหน้าเคาน์เตอร์
  // (ที่ยืนจริง) จึงไม่มีทางรู้เลยว่ามีออร์เดอร์ออนไลน์เข้ามา จนกว่าจะเผลอกดเข้าแท็บนั้น
  // และไม่มีป้ายนับให้เห็นด้วย · ตอนนี้ดึงทุกแท็บ (ช้าลงเมื่อไม่ได้เปิดอยู่) พร้อมป้าย+เสียง
  useLiveRefresh({
    enabled: Boolean(token) && session?.businessArchetype === "restaurant",
    intervalMs: alertPollIntervalMs({ focused: tab === "incoming", visible: posPageVisible }),
    onRefresh: (signal) => refreshIncomingOrders(true, signal),
  });

  useEffect(() => {
    if (tab !== "sell" || !token || !session?.shift) return;
    if (!parked.some((row) => row.pharmacyReview && !row.pharmacyReview.canResume)) return;
    // ปกติ POS ไม่ poll แต่สถานะอนุมัติเภสัชถูกเปลี่ยนจากอีกหน้าจอได้จริง
    // จึงตามดูเฉพาะตอนมีบิลพักที่ยังรอ approval เท่านั้น
    const timer = window.setInterval(() => { void refreshParked(); }, 20000);
    return () => window.clearInterval(timer);
  }, [token, tab, session?.shift?.id, parked]);

  // สิทธิ์ใช้เงินส่วนตัวผูกกับคนที่กด PIN ไม่ใช่เครื่องขาย เปลี่ยนคนแล้วต้อง
  // โหลดสิทธิ์ใหม่ก่อนแสดงโหมดเจ้าของคนเดียว
  useEffect(() => {
    expenseRefreshSeqRef.current += 1;
    setCanUsePersonalFunds(false);
    setCanManagePettyCash(false);
    setExpenseAccessError(null);
    setExpenses([]);
    setPettyCashBalance(0);
    setPettyCashEntries([]);
    setExpenseApproverId("");
    setExpenseApproverPin("");
    setSettleApproverId("");
    setSettleApproverPin("");
    setSettleExpenseId(null);
    setExpenseMode((current) => current === "PERSONAL" || current === "PETTY_CASH" ? "DIRECT" : current);
  }, [cashierId]);

  // ส่วนลดสมาชิก/แต้ม คิดใหม่ทุกครั้งที่ตะกร้าหรือแต้มที่ขอแลกเปลี่ยน
  // debounce สั้น ๆ กันยิงถี่ตอนพนักงานพิมพ์จำนวนแต้ม
  useEffect(() => {
    if (!token || (!boardGameCheckout && total <= 0)) {
      setMemberPreview(null);
      setMemberPreviewAppliedKey(null);
      return;
    }
    if (!boardGameCheckout && !member && !pointsToRedeem && !couponCode.trim() && !approvedDiscount) {
      setMemberPreview(null);
      setMemberPreviewAppliedKey(null);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch("/api/pos/member/preview", {
          method: "POST",
          headers: { ...authHeaders, "content-type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify(memberPreviewRequestBody),
        });
        if (!res.ok) {
          setMemberPreview(null);
          setMemberPreviewAppliedKey(null);
          return;
        }
        const preview = await res.json();
        if (!controller.signal.aborted) {
          setMemberPreview(preview);
          setMemberPreviewAppliedKey(memberPreviewRequestKey);
          // Server อาจตัดเศษหน่วยหรือชนเพดานส่วนลด ให้ตัวเลขที่พนักงานเห็นตรงกับ
          // pointsUsed ที่จะส่งไปตัดจริง ไม่แสดง 3,045 ขณะที่กำลังใช้เพียง 3,000
          const requested = Math.max(0, Math.floor(Number(pointsToRedeem) || 0));
          const used = Math.max(0, Math.floor(Number(preview.pointsUsed) || 0));
          // ระหว่างกำลังพิมพ์อาจมีค่า 3 หรือ 30 ชั่วคราว อย่ารีบล้างช่องก่อนครบ
          // หน่วยแรก; เมื่อออกจากช่อง normalizeTypedPoints จะจัดการค่าที่ไม่ครบเอง
          const previewRedeemUnit = Number(preview.redeemPointsPerUnit) || redeemPointsPerUnit;
          if (requested >= previewRedeemUnit && used !== requested) {
            setPointsToRedeem(used > 0 ? String(used) : "");
          }
        }
      } catch {
        if (!controller.signal.aborted) {
          setMemberPreview(null);
          setMemberPreviewAppliedKey(null);
        }
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [token, authHeaders, boardGameCheckout, total, member, pointsToRedeem, couponCode, approvedDiscount, memberPreviewRequestKey]);

  // ปัดเศษเงินสด: ต้องคิดให้ตรงกับ server เป๊ะ ๆ (pos.ts: ปัดเฉพาะบิลที่ทุกวิธี
  // จ่ายเป็นเงินสด) ไม่งั้นยอดที่ส่งไปไม่ตรงกับที่ server คิด → PAYMENT_MISMATCH
  // และบิลถูกยกเลิกทิ้ง · ก่อนกรอกจำนวนเงิน ใช้ "วิธีจ่ายที่เลือกไว้" ตัดสินแทน
  const roundingDelta = useMemo(
    // server ปัดเศษจากยอด "สินค้าหลังหักส่วนลด + ค่าบริการ" (createOrder คืน
    // amountDue = finalTotal) ไม่ใช่จากฐานส่วนลดอย่างเดียว
    // ปัดจากยอดก่อนส่วนลดจะได้เลขคนละตัวแล้วบิลถูกยกเลิกทิ้ง
    () => cashRoundingForPayments(
      payableBeforeRounding,
      session?.vat.cashRounding ?? "NONE",
      payments
    ),
    [session?.vat.cashRounding, payableBeforeRounding, payments]
  );
  /** ยอดที่ต้องเก็บจริง = ยอดสินค้า − ส่วนลด + ค่าบริการ + ปัดเศษ */
  const amountDue = useMemo(
    () => Math.round((payableBeforeRounding + roundingDelta) * 100) / 100,
    [payableBeforeRounding, roundingDelta]
  );
  useEffect(() => {
    if (suppressCustomerDisplay) return;
    const ch = displayChannel.current;
    if (!ch) return;
    if (!token || tokenRejected || !session?.shift || !cashierId || !pin || tab !== "sell") {
      const idle = { ...EMPTY_CUSTOMER_DISPLAY, brand: displayBrand(session) };
      displayPayload.current = idle;
      ch.postMessage(idle);
      return;
    }
    const completed = cart.length === 0 && openItems.length === 0 && extraTotal === 0 && !boardGameCheckout ? justSold : null;
    const needsPreview = Boolean(boardGameCheckout || member || pointsToRedeem || couponCode.trim() || approvedDiscount);
    const pendingPricing = (needsPreview || Boolean(memberPreview)) && (!memberPreview || memberPreview.status !== "READY"
      || memberPreviewAppliedKey !== memberPreviewRequestKey);
    const payload = {
      brand: displayBrand(session),
      pendingApproval: Boolean(approvedDiscount?.amount),
      pendingPricing,
      lines: [
        ...cart.map((l) => ({
          name: l.receiptName,
          size: l.size && l.size !== "-" ? l.size : null,
          // จอลูกค้าต้องอ่านกฎเดียวกับตะกร้าและยอดรวม — ของชั่งขายบอกเป็นกรัม
          qty: cartLineCharge(l, undefined).chargedQty,
          unitName: l.unitName,
          amount: cartLineCharge(l, tierPriceByKey.get(l.key)).amount,
        })),
        ...openItems
          .filter((item) => item.label.trim() && Number(item.qty) > 0 && Number(item.unitAmount) > 0)
          .map((item) => ({
            name: item.label.trim(), size: null, qty: Number(item.qty), unitName: "",
            amount: Math.round(Number(item.qty) * Number(item.unitAmount) * 100) / 100,
          })),
        ...extraLines
          .filter((x) => x.label.trim() && Number(x.unitAmount) > 0)
          .map((x) => ({
            name: x.label.trim(), size: null, qty: 1, unitName: "", amount: Number(x.unitAmount),
          })),
        ...(boardGameCheckout ? [{
          name: boardGameCheckout.sessionGroupCount > 1
            ? posText("ค่าเล่นบอร์ดเกม · {v0} กลุ่ม {v1}", { v0: boardGameCheckout.tableName, v1: boardGameCheckout.groupNo })
            : posText("ค่าเล่นบอร์ดเกม · {v0}", { v0: boardGameCheckout.tableName }),
          size: null,
          qty: 1,
          unitName: "",
          amount: boardGameCheckout.totalDue,
        }] : []),
      ],
      itemCount,
      total: Math.round((total + openItemTotal) * 100) / 100,
      discountTotal,
      amountDue,
      memberAttached: completed ? completed.memberAttached : Boolean(member),
      memberName: displayMemberName(completed ? completed.memberName : member?.name),
      pointsEarned: completed ? completed.pointsEarned : null,
      pointsBalance: completed ? completed.pointsBalance : member?.pointsBalance ?? null,
      pointsWillEarn: openItems.length ? null : memberPreview?.pointsWillEarn ?? null,
      paymentQr: (() => {
        const configuredQr = session?.store?.paymentQr;
        const qrAmount = Math.round(payments
          .filter((payment) => payment.method === "QR")
          .reduce((sum, payment) => sum + Math.max(0, Number(payment.amount) || 0), 0) * 100) / 100;
        return !openItems.length && !pendingPricing && !approvedDiscount?.amount && configuredQr && qrAmount > 0
          ? { ...configuredQr, amount: qrAmount }
          : null;
      })(),
      // A stable sale ID keeps display heartbeats from restarting the thank-you timer.
      finished: completed
        ? { id: completed.id, completedAt: completed.completedAt, total: completed.total, tendered: completed.tendered,
            change: completed.change, taxRequestUrl: completed.taxRequestUrl, pickupQueueLabel: completed.pickupQueueLabel }
        : null,
    };
    displayPayload.current = payload;
    ch.postMessage(payload);
  }, [suppressCustomerDisplay, token, tokenRejected, cashierId, pin, tab, cart, openItems, openItemTotal, extraLines, extraTotal, boardGameCheckout, itemCount, total, discountTotal, amountDue, member, memberPreview, memberPreviewAppliedKey, memberPreviewRequestKey, pointsToRedeem, couponCode, approvedDiscount, justSold, tierPriceByKey, payments, session]);

  const pharmacyReviewOfferCartKey = useMemo(
    () => JSON.stringify(cart.map((line) => [line.key, line.packQty, line.size, line.packCode])),
    [cart],
  );

  useEffect(() => {
    if (pharmacyReviewOffer) setPharmacyReviewOffer(null);
  }, [pharmacyReviewOfferCartKey]);

  /**
   * ตะกร้าเปลี่ยน = การอนุมัติของเภสัชกรหมดอายุ (9.29)
   *
   * เภสัชกรอนุมัติ "ตะกร้าใบนี้" ไม่ใช่ "เครื่องนี้ช่วงนี้" · ถ้าไม่ล้าง แคชเชียร์เพิ่มยาอีกตัว
   * หลังเภสัชกรเดินไปแล้วก็จะถูกอนุมัติไปด้วยเงียบ ๆ (server อนุมัติทุก SKU ที่ติดกฎอยู่ใน
   * บิลที่ยิงมา) แล้วหลักฐานจะบันทึกชื่อเภสัชกรกับยาที่เขาไม่เคยเห็น
   */
  useEffect(() => {
    // การ์ดที่ค้างอยู่พูดถึงรายการของตะกร้าใบก่อน — ปล่อยไว้แล้วพนักงานอ่านผิดตัว
    setPharmacistAuthOffer(null);
    if (pharmacistAuth) {
      setPharmacistAuth(null);
      setNotice({
        type: "error",
        text: posText("ตะกร้าเปลี่ยนหลังเภสัชกรอนุมัติ — ให้เภสัชกรตรวจและกด PIN อนุมัติใหม่"),
      });
    }
  }, [pharmacyReviewOfferCartKey]);

  // ฟอร์มย่อใช้ได้เมื่อ: ยังไม่กดจ่ายผสม + มีรายการเดียว + เป็นเงินสด
  const simpleCash = !splitMode && payments.length === 1 && payments[0]?.method === "CASH";
  const cashChangePreview = (() => {
    if (!simpleCash) return null;
    const t = Number(payments[0]?.tendered);
    if (!Number.isFinite(t) || t <= 0 || amountDue <= 0) return null;
    return Math.max(0, Math.round((t - amountDue) * 100) / 100);
  })();

  const paymentSummary = useMemo(() => {
    const normalized = payments.map((payment) => {
      const amount = Number(payment.amount);
      const tendered = payment.method === "CASH" ? Number(payment.tendered) : NaN;
      const safeAmount = Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) / 100 : 0;
      const safeTendered =
        payment.method === "CASH" && Number.isFinite(tendered) && tendered > 0 ? Math.round(tendered * 100) / 100 : 0;
      return {
        ...payment,
        numericAmount: safeAmount,
        numericTendered: safeTendered,
        numericChange:
          payment.method === "CASH" && safeTendered > 0
            ? Math.max(0, Math.round((safeTendered - safeAmount) * 100) / 100)
            : 0,
      };
    });
    const paid = Math.round(normalized.reduce((sum, payment) => sum + payment.numericAmount, 0) * 100) / 100;
    const remaining = Math.round((amountDue - paid) * 100) / 100;
    return { normalized, paid, remaining };
  }, [payments, amountDue]);

  /**
   * เหตุผลที่ยังกดชำระเงินไม่ได้ — เรียงตามลำดับที่พนักงานต้องลงมือทำ
   * null = กดได้
   */
  const payBlockedReason: string | null = (() => {
    if (hasPendingDepositSale) return posText("มีรายการมัดจำรอตรวจสอบ — ไปแท็บมัดจำและกดตรวจรายการเดิม");
    if (blindOpen) return posText("กำลังอยู่ในโหมดคืนไม่มีใบเสร็จ — ยืนยันคืนหรือยกเลิกรายการนี้ก่อน");
    if (boardGameCheckoutLoading) return posText("กำลังโหลดบิลเวลาเล่น");
    if (cart.length === 0 && openItems.length === 0 && !boardGameCheckout) return posText("ยังไม่มีสินค้าในบิล");
    if (openItems.length && (boardGameCheckout || couponCode.trim() || Number(pointsToRedeem) > 0 || approvedDiscount))
      return posText("สินค้าชั่วคราวใช้กับบิลเงินสดที่ไม่มีคูปอง แต้ม หรือส่วนลดมือ");
    if (openItems.length && (payments.length !== 1 || payments[0].method !== "CASH"))
      return posText("สินค้าชั่วคราวรับชำระด้วยเงินสดเท่านั้น");
    if (!parsePosOpenItems(openItems.map((item) => ({
      label: item.label, qty: Number(item.qty), unitAmount: Number(item.unitAmount),
      vatCategory: item.vatCategory,
    }))).ok)
      return posText("กรอกชื่อ จำนวน ราคา และ VAT ของสินค้าชั่วคราวให้ครบ");
    if (!session?.shift) return posText("ยังไม่ได้เปิดกะ");
    if (!cashierId) return posText("เลือกผู้ขายก่อน");
    if (!pin) return posText("ใส่ PIN ของผู้ขาย");
    // เคสในคิวยังไม่อนุมัติ = รอ · **แต่** ถ้าเภสัชกรเดินมาอนุมัติที่เครื่องแล้ว (9.29)
    // ไม่ต้องรอคิวอีก ไม่งั้นบิลที่ส่งเข้าคิวไปแล้วจะติดค้างแม้เภสัชกรยืนอยู่ตรงนั้น
    if (pharmacyReviewLink && pharmacyReviewLink.status !== "APPROVED" && !pharmacistAuth) {
      return posText("รอเภสัชกรอนุมัติเคส {v0}", { v0: pharmacyReviewLink.caseCode });
    }
    const needsDiscountPreview = Boolean(boardGameCheckout || member || pointsToRedeem || couponCode.trim() || approvedDiscount);
    if (needsDiscountPreview && (
      !memberPreview
      || memberPreviewAppliedKey !== memberPreviewRequestKey
      || (!boardGameCheckout && Math.abs(Number(memberPreview.subtotal) - total) > 0.001)
    )) return posText("กำลังตรวจราคาสมาชิก คูปอง และแต้มล่าสุด");
    if (needsDiscountPreview && memberPreview?.status !== "READY") {
      return memberPreview?.reason || memberPreview?.couponError || posText("ตรวจราคาบิลล่าสุดไม่สำเร็จ");
    }
    if (paymentSummary.remaining > 0.01) return posText("ยังรับเงินไม่ครบ — ขาด ฿{v0}", { v0: baht(paymentSummary.remaining) });
    if (paymentSummary.remaining < -0.01) return posText("ยอดรับเกินไป ฿{v0}", { v0: baht(Math.abs(paymentSummary.remaining)) });
    if (!canSell) return posText("ยังขายไม่ได้");
    return null;
  })();

  /**
   * ทำไมปุ่ม "สร้างบิล + รับมัดจำ" ยังกดไม่ได้ — รูปแบบเดียวกับ payBlockedReason
   *
   * createDepositFromCart() คืนค่าเงียบ ๆ เมื่อไม่มีกะ/ผู้ขาย/PIN (กดแล้วไม่มีอะไร
   * เกิดขึ้นเลย ไม่มีข้อความ) ส่วนกรณีไม่ได้ใส่ยอดจะเด้ง toast แดงหลังกด ทั้งสองแบบ
   * บอกทีหลังทั้งคู่ ทั้งที่รู้ได้ตั้งแต่ก่อนกด — ที่เคาน์เตอร์มีลูกค้ายืนรออยู่
   */
  const cartDepositBlockedReason: string | null = (() => {
    if (hasPendingDepositSale) return null; // ปุ่มเปลี่ยนหน้าที่เป็น "ตรวจรายการมัดจำเดิม"
    if (hasPendingSale) return posText("มีบิลขายรอตรวจสอบ — ปิดให้จบก่อน");
    if (openItems.length > 0) return posText("บิลมัดจำไม่รองรับสินค้าชั่วคราว — ปิดหรือลบรายการชั่วคราวก่อน");
    if (cart.length === 0) return posText("ยังไม่มีสินค้าในบิล");
    if (!session?.shift) return posText("ยังไม่ได้เปิดกะ");
    if (!cashierId) return posText("เลือกผู้ขายก่อน");
    if (!pin) return posText("ใส่ PIN ของผู้ขาย");
    const amount = Number(cartDepositAmount);
    if (!cartDepositAmount.trim() || !Number.isFinite(amount) || amount <= 0) return posText("ใส่ยอดมัดจำก่อน");
    // ตรงกับด่านใน createDepositFromCart — รับเต็มยอดคือการขายปกติ ไม่ใช่มัดจำ
    if (amount >= amountDue) return posText("ยอดมัดจำต้องน้อยกว่า ฿{v0}", { v0: baht(amountDue) });
    return null;
  })();

  async function handleScan(
    code: string,
    size?: string | null,
    mode: "sale" | "lookup" = lookupMode ? "lookup" : "sale",
    restoreFocus = true
  ) {
    if (hasPendingOrderWrite) {
      setNotice({ type: "error", text: posText("มีบิลรอตรวจสอบอยู่ กรุณากดชำระเงินซ้ำให้จบก่อนแก้รายการ") });
      return;
    }
    const trimmed = code.trim();
    if (!trimmed || !token) return;
    scanRef.current?.clear();
    setVariantSelection(null);
    try {
      const params = new URLSearchParams({ code: trimmed });
      if (size?.trim()) params.set("size", size.trim().toUpperCase());
      // ขอรูปเฉพาะตอนเช็คของ — เส้นทางขายต้องไม่แบกคิวรีรูปทุกชิ้นที่ยิง
      if (mode === "lookup") params.set("withImage", "1");
      const res = await fetch(`/api/pos/scan?${params.toString()}`, {
        headers: authHeaders,
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok) {
        if (
          res.status === 409
          && data?.reason === "VARIANT_SELECTION_REQUIRED"
          && data?.selection
          && Array.isArray(data.selection.variants)
        ) {
          setVariantSelection(data.selection as VariantSelectionPrompt);
          setNotice({ type: "error", text: data?.error ?? posText("สินค้านี้มีหลายไซซ์ กรุณาเลือกไซซ์") });
          return;
        }
        setNotice({ type: "error", text: data?.error ?? posText("ยิงไม่สำเร็จ") });
        return;
      }
      const hit: ScanHit = data;
      // ยิงของชิ้นถัดไปคือสัญญาณว่าลูกค้าคนใหม่มาแล้ว — เก็บผลบิลก่อนให้เอง
      // รวมถึงใบเสร็จที่เปิดค้างไว้ ไม่งั้นบิลของลูกค้าคนก่อนบังจอคนถัดไป
      if (justSold) setJustSold(null);
      if (receiptModalOpen) setReceiptModalOpen(false);
      if (mode === "lookup") {
        setLookup(hit);
        setNotice(null);
        return;
      }
      chooseModifiers(hit);
      if (tab === "returns" && blindOpen) {
        setRecentSalesQuery(trimmed);
        setRecentOpen(true);
        await loadRecentReceipts(trimmed);
      }
      setNotice(null);
    } catch (e: any) {
      setNotice({ type: "error", text: String(e?.message ?? e) });
    } finally {
      if (restoreFocus) scanRef.current?.focus();
    }
  }

  async function handleStockScan(code: string) {
    if (stockReceiveRequestRef.current || stockLoading || stockReadFailed) return;
    const version = stockReadVersion.current;
    const order = stockOrder;
    if (!order) {
      setNotice({ type: "error", text: posText("เลือกใบสั่งซื้อก่อนยิงสินค้าเข้าสต็อก") });
      return;
    }
    const trimmed = code.trim();
    if (!trimmed || !token) return;
    try {
      const res = await fetch(`/api/pos/scan?${new URLSearchParams({ code: trimmed })}`, {
        headers: authHeaders,
        cache: "no-store",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error ?? posText("ไม่พบสินค้าจากรหัสนี้"));
      const hit = data as ScanHit;
      if (stockReceiveRequestRef.current || version !== stockReadVersion.current) return;
      const pending = order.items.filter((line) => line.qtyReceived < line.qtyOrdered);
      const exact = pending.find((line) =>
        line.sku === hit.sku && line.size.localeCompare(hit.size, undefined, { sensitivity: "accent" }) === 0
      );
      const sameSku = pending.filter((line) => line.sku === hit.sku);
      const line = exact ?? (sameSku.length === 1 ? sameSku[0] : null);
      if (!line) {
        setNotice({
          type: "error",
          text: sameSku.length > 1
            ? posText("{v0} มีหลายขนาดใน PO — เลือกเพิ่มจำนวนที่บรรทัดให้ตรงก่อน", { v0: hit.sku })
            : posText("{v0} · {v1} ไม่อยู่ในรายการค้างรับของ PO นี้", { v0: hit.sku, v1: hit.size }),
        });
        return;
      }
      const key = stockLineKey(line.sku, line.size);
      const increment = Math.max(1, Number(hit.baseQty) || 1);
      const remaining = line.qtyOrdered - line.qtyReceived;
      const currentDraft = stockDraftRef.current;
      const current = currentDraft[key]?.qty ?? 0;
      if (current + increment > remaining) {
        setNotice({ type: "error", text: posText("{v0} · {v1} รับเกิน PO — เหลือรับได้ {v2}", { v0: line.sku, v1: line.size, v2: remaining - current }) });
        return;
      }
      replaceStockDraft({
        ...currentDraft,
        [key]: {
          qty: current + increment,
          lotNo: currentDraft[key]?.lotNo ?? "",
          expiryDate: currentDraft[key]?.expiryDate ?? "",
        },
      });
      stockReceiveRequestRef.current = null;
      setNotice({ type: "ok", text: posText("สแกน {v0} · {v1} +{v2} หน่วย", { v0: line.sku, v1: line.size, v2: increment }) });
    } catch (e: any) {
      setNotice({ type: "error", text: posText("ยิงรับสินค้าไม่สำเร็จ: {v0}", { v0: String(e?.message ?? e) }) });
    }
  }

  function updateStockDraft(
    line: PosPurchaseDetail["items"][number],
    patch: Partial<{ qty: number; lotNo: string; expiryDate: string }>
  ) {
    if (stockReceiveRequestRef.current || stockLoading || stockReadFailed) return;
    const key = stockLineKey(line.sku, line.size);
    const remaining = Math.max(0, line.qtyOrdered - line.qtyReceived);
    const currentDraft = stockDraftRef.current;
    const current = currentDraft[key] ?? { qty: 0, lotNo: "", expiryDate: "" };
    const qty = patch.qty == null ? current.qty : Math.min(remaining, Math.max(0, Math.trunc(patch.qty)));
    const next = { ...currentDraft };
    if (qty === 0 && patch.lotNo == null && patch.expiryDate == null) delete next[key];
    else next[key] = { ...current, ...patch, qty };
    replaceStockDraft(next);
    stockReceiveRequestRef.current = null;
  }

  async function submitStockReceive() {
    if (!stockOrder || stockReceiveInFlight.current || stockLoading || stockReadFailed) return;
    const items = stockOrder.items.flatMap((line) => {
      const draft = stockDraft[stockLineKey(line.sku, line.size)];
      return draft?.qty > 0 ? [{
        sku: line.sku,
        size: line.size,
        qty: draft.qty,
        lotNo: draft.lotNo.trim() || null,
        expiryDate: draft.expiryDate || null,
      }] : [];
    });
    if (!items.length) {
      setNotice({ type: "error", text: posText("ยังไม่มีสินค้าที่สแกนหรือระบุจำนวนรับ") });
      return;
    }
    // A retry of an unconfirmed receipt must go out unchanged, so it is not asked about again.
    const expired = stockReceiveUncertain ? [] : items.filter((line) => line.expiryDate && line.expiryDate < bangkokDateKey());
    if (expired.length && !window.confirm(posText("{v0} หมดอายุไปแล้ว ตรวจวันบนฉลากอีกครั้ง ต้องการรับเข้าสต็อกต่อไหม", {
      v0: expired.map((line) => `${line.sku}/${line.size} (${line.expiryDate})`).join(", "),
    }))) return;
    const signature = JSON.stringify({ poId: stockOrder.id, items });
    if (!stockReceiveRequestRef.current || stockReceiveRequestRef.current.signature !== signature) {
      stockReceiveRequestRef.current = {
        signature,
        key: `${session?.device.code ?? "POS"}-receive-${crypto.randomUUID()}`,
      };
    }
    setStockReceiving(true);
    stockReceiveInFlight.current = true;
    try {
      if (!stockPendingStorageKey) throw Object.assign(new Error(posText("ยังโหลดข้อมูลเครื่องไม่ครบ กรุณาลองใหม่")), { decided: true });
      try {
        window.localStorage.setItem(stockPendingStorageKey, JSON.stringify({
          order: stockOrder, draft: stockDraft, receiverId: stockReceiverId, request: stockReceiveRequestRef.current,
        }));
      } catch { throw Object.assign(new Error(posText("เก็บรายการเพื่อป้องกันรับซ้ำไม่ได้ กรุณาตรวจพื้นที่จัดเก็บของเครื่อง")), { decided: true }); }
      const data = await postPosPurchase({
        action: "receive",
        poId: stockOrder.id,
        items,
        idempotencyKey: stockReceiveRequestRef.current.key,
      });
      const receivedUnits = items.reduce((sum, line) => sum + line.qty, 0);
      const receiptNotice = data.replayed ? posText("รายการรับเดิมบันทึกไว้แล้ว ไม่เพิ่มสต็อกซ้ำ") : posText("รับสินค้า {v0} หน่วยแล้ว · {v1}", { v0: receivedUnits, v1: data.status === "RECEIVED" ? posText("ครบตามใบสั่งซื้อ") : posText("ยังมีสินค้าค้างรับ") });
      setNotice({ type: "ok", text: receiptNotice });
      replaceStockDraft({});
      stockReceiveRequestRef.current = null;
      try { window.localStorage.removeItem(stockPendingStorageKey); } catch {}
      setStockReceiveUncertain(false);
      const refreshed = await loadReceivableOrders(data.status === "PARTIAL" ? stockOrder.id : null);
      if (!refreshed) setNotice({ type: "ok", text: posText("{v0} · แต่โหลดข้อมูลล่าสุดไม่ได้ กรุณากดโหลด PO ค้างรับก่อนรับครั้งถัดไป", { v0: receiptNotice }) });
      if (data.status === "RECEIVED") setStockOrder(null);
    } catch (e: any) {
      if (e?.decided && (!stockReceiveUncertain || e?.business)) {
        stockReceiveRequestRef.current = null;
        try { window.localStorage.removeItem(stockPendingStorageKey); } catch {}
        setStockReceiveUncertain(false);
        setNotice({ type: "error", text: posText("รับสินค้าไม่สำเร็จ: {v0}", { v0: String(e?.message ?? e) }) });
      } else {
        setStockReceiveUncertain(true);
        setNotice({ type: "error", text: posText("{v0}ยังยืนยันผลรับสินค้าไม่ได้ กดตรวจรายการเดิมอีกครั้ง ระบบจะใช้คำขอเดิมโดยไม่เพิ่มสต็อกซ้ำ", { v0: e?.decided ? `${e.message} · ` : "" }) });
      }
    } finally {
      stockReceiveInFlight.current = false;
      setStockReceiving(false);
    }
  }

  async function loadLastReceiptFromServer() {
    if (!token) return;
    try {
      const res = await fetch("/api/pos/last-sale", { headers: authHeaders, cache: "no-store" });
      const data = await res.json().catch(() => ({ sale: null }));
      if (!res.ok) {
        setNotice({ type: "error", text: data?.error ?? posText("โหลดบิลล่าสุดไม่สำเร็จ (HTTP {v0})", { v0: res.status }) });
        return;
      }
      if (!data?.sale) {
        setNotice({ type: "error", text: posText("ยังไม่มีบิลล่าสุดของเครื่องนี้ให้พิมพ์ซ้ำ") });
        return;
      }
      const serverReceipt: Receipt = {
        orderId: data.sale.orderId ?? null,
        taxRequestUrl: data.sale.taxRequestUrl ?? null,
        docNo: data.sale.docNo ?? null,
        receiptNo: data.sale.receiptNo ?? data.sale.docNo ?? null,
        billNo: data.sale.billNo ?? data.sale.docNo ?? null,
        orderStatus: data.sale.orderStatus ?? null,
        offlineTenderedAt: data.sale.offlineTenderedAt ?? null,
        offlineSyncedAt: data.sale.offlineSyncedAt ?? null,
        saleLocationId: data.sale.saleLocationId ?? null,
        posDeviceId: data.sale.posDeviceId ?? null,
        shiftId: data.sale.shiftId ?? null,
        lines: (data.sale.lines ?? []).map((line: any, idx: number) => ({
          orderItemId: line.orderItemId == null ? undefined : String(line.orderItemId),
          sku: String(line.sku ?? ""),
          productName: String(line.receiptName ?? ""),
          receiptName: String(line.receiptName ?? ""),
          size: String(line.size ?? ""),
          packCode: String(line.packCode ?? "BASE"),
          unitName: String(line.unitName ?? posText("ชิ้น")),
          baseQty: Number(line.baseQty ?? 1),
          packPrice: Number(line.packPrice ?? 0),
          basePrice: Number(line.basePrice ?? 0),
          priceTiers: line.priceTiers ?? [],
          serialTracked: line.serialTracked === true,
          promotion: line.promotion ?? null,
          available: 0,
          packQty: Number(line.packQty ?? 1),
          key: `last-${idx}-${String(line.sku ?? "")}`,
          returnedPackQty: Number(line.returnedPackQty ?? 0),
          refundablePackQty: Number(line.refundablePackQty ?? 0),
        })),
        total: Number(data.sale.total ?? 0),
        tendered: data.sale.cashTendered == null ? null : Number(data.sale.cashTendered),
        change: data.sale.cashChange == null ? null : Number(data.sale.cashChange),
        at: new Date(String(data.sale.soldAt ?? "")).toLocaleString("th-TH"),
        atIso: String(data.sale.soldAt ?? "") || null,
        cashier: String(data.sale.cashierName ?? ""),
        storeName: data.sale.storeName ?? null,
        branchCode: data.sale.branchCode ?? null,
        posLabel: data.sale.posLabel ?? null,
        vatRegistered: Boolean(data.sale.vatRegistered),
        taxId: data.sale.taxId ?? session?.store?.taxId ?? null,
        vat: parseReceiptVat(data.sale.vat),
        roundingAmount: Number(data.sale.roundingAmount ?? 0),
        paymentLabel: Array.isArray(data.sale.payments) && data.sale.payments.length > 1
          ? posText("จ่ายหลายวิธี")
          : data.sale.paymentMethod ?? posText("ไม่ระบุ"),
        paymentRef: data.sale.paymentRef ?? null,
        payments: Array.isArray(data.sale.payments)
          ? data.sale.payments.map((payment: any) => {
              const method = String(payment.method ?? "");
              return {
                id: payment.id == null ? undefined : String(payment.id),
                method,
                label: posPaymentMethodLabel(method),
                amount: Number(payment.amount ?? 0),
                ref: payment.ref ?? null,
                tendered: payment.cashTendered == null ? null : Number(payment.cashTendered),
                change: payment.cashChange == null ? null : Number(payment.cashChange),
              };
            })
          : [],
        refunds: Array.isArray(data.sale.refunds) ? data.sale.refunds : [],
        returnEvents: Array.isArray(data.sale.returnEvents) ? data.sale.returnEvents : [],
        discountLines: Array.isArray(data.sale.discountLines) ? data.sale.discountLines : [],
        extraLines: Array.isArray(data.sale.extraLines) ? data.sale.extraLines : [],
        memberNo: data.sale.memberNo ?? null,
        memberName: data.sale.memberName ?? null,
        pickupQueueLabel: typeof data.sale.pickupQueueLabel === "string" ? data.sale.pickupQueueLabel : null,
        pointsEarned: data.sale.pointsEarned ?? null,
        pointsBalance: data.sale.pointsBalance ?? null,
        pointsExpiring: data.sale.pointsExpiring ?? null,
        pointsExpireAt: data.sale.pointsExpireAt ?? null,
        promotionNotes: data.sale.promotionNotes ?? [],
        boardGameTimeNotes: data.sale.boardGameTimeNotes ?? [],
      };
      setReceipt(serverReceipt);
      window.localStorage.setItem(LAST_RECEIPT_KEY, JSON.stringify(serverReceipt));
      setNotice({ type: "ok", text: posText("โหลดบิลล่าสุดแล้ว พร้อมพิมพ์ซ้ำ") });
    } catch (e: any) {
      setNotice({ type: "error", text: posText("โหลดบิลล่าสุดไม่สำเร็จ: {v0}", { v0: String(e?.message ?? e) }) });
    }
  }

  // The recent-sales list is filtered and paginated. Only the device session
  // knows the totals and pending settlements for the entire current shift.
  async function refreshReturnState() {
    await Promise.all([loadSession(), loadRecentReceipts(recentSalesQuery)]);
  }

  async function loadRecentReceipts(query = recentSalesQuery) {
    if (!token) return;
    try {
      const params = new URLSearchParams({ limit: "20" });
      if (query.trim()) params.set("q", query.trim());
      const res = await fetch(`/api/pos/recent-sales?${params.toString()}`, { headers: authHeaders, cache: "no-store" });
      const data = await res.json().catch(() => ({ sales: [] }));
      if (!res.ok) return;
      const sales = Array.isArray(data?.sales) ? data.sales : [];
      // เจอเป็นบิลมัดจำแทน — ชี้ทางไปแท็บมัดจำ ไม่ใช่ตอบว่า "ไม่พบ"
      setRecentDepositMatches(Array.isArray(data?.depositMatches) ? data.depositMatches : []);
      setRecentReceipts(
        sales.map((sale: any, saleIndex: number) => ({
          orderId: sale.orderId ?? null,
          docNo: sale.docNo ?? null,
          taxRequestUrl: sale.taxRequestUrl ?? null,
          receiptNo: sale.receiptNo ?? sale.docNo ?? null,
          billNo: sale.billNo ?? sale.docNo ?? null,
          sourceChannel: sale.sourceChannel ?? "pos",
          returnEligible: sale.returnEligible !== false,
          returnBlockedReason: sale.returnBlockedReason ?? null,
          saleLocationId: sale.saleLocationId ?? null,
          posDeviceId: sale.posDeviceId ?? null,
          orderStatus: sale.orderStatus ?? null,
          offlineTenderedAt: sale.offlineTenderedAt ?? null,
          offlineSyncedAt: sale.offlineSyncedAt ?? null,
          voidedAt: sale.voidedAt ?? null,
          shiftId: sale.shiftId ?? null,
          lines: (sale.lines ?? []).map((line: any, idx: number) => ({
            orderItemId: line.orderItemId == null ? undefined : String(line.orderItemId),
            sku: String(line.sku ?? ""),
            productName: String(line.receiptName ?? ""),
            receiptName: String(line.receiptName ?? ""),
            size: String(line.size ?? ""),
            packCode: String(line.packCode ?? "BASE"),
            unitName: String(line.unitName ?? posText("ชิ้น")),
            baseQty: Number(line.baseQty ?? 1),
            packPrice: Number(line.packPrice ?? 0),
            basePrice: Number(line.basePrice ?? 0),
            available: 0,
            packQty: Number(line.packQty ?? 1),
            key: `recent-${saleIndex}-${idx}-${String(line.sku ?? "")}`,
            returnedPackQty: Number(line.returnedPackQty ?? 0),
            refundablePackQty: Number(line.refundablePackQty ?? 0),
          })),
          total: Number(sale.total ?? 0),
          tendered: sale.cashTendered == null ? null : Number(sale.cashTendered),
          change: sale.cashChange == null ? null : Number(sale.cashChange),
          at: new Date(String(sale.soldAt ?? "")).toLocaleString("th-TH"),
          atIso: String(sale.soldAt ?? "") || null,
          cashier: String(sale.cashierName ?? ""),
          storeName: sale.locationName ?? null,
          branchCode: sale.branchCode ?? null,
          posLabel: sale.posLabel ?? null,
          vatRegistered: Boolean(session?.vat.registered),
          taxId: session?.store?.taxId ?? null,
          vat: parseReceiptVat(sale.vat),
          roundingAmount: Number(sale.roundingAmount ?? 0),
          memberName: sale.memberName ?? null,
          memberNo: sale.memberNo ?? null,
          memberPhone: sale.memberPhone ?? null,
          pickupQueueLabel: typeof sale.pickupQueueLabel === "string" ? sale.pickupQueueLabel : null,
          paymentLabel:
            Array.isArray(sale.payments) && sale.payments.length > 1 ? posText("จ่ายหลายวิธี") : sale.paymentMethod ?? posText("ไม่ระบุ"),
          paymentRef: sale.paymentRef ?? null,
          payments: Array.isArray(sale.payments)
            ? sale.payments.map((payment: any) => {
                const method = String(payment.method ?? "");
                return {
                  id: payment.id == null ? undefined : String(payment.id),
                  method,
                  label: posPaymentMethodLabel(method),
                  amount: Number(payment.amount ?? 0),
                  ref: payment.ref ?? null,
                  tendered: payment.cashTendered == null ? null : Number(payment.cashTendered),
                  change: payment.cashChange == null ? null : Number(payment.cashChange),
                };
              })
            : [],
          refunds: Array.isArray(sale.refunds) ? sale.refunds : [],
          returnEvents: Array.isArray(sale.returnEvents) ? sale.returnEvents : [],
          discountLines: Array.isArray(sale.discountLines) ? sale.discountLines : [],
          extraLines: Array.isArray(sale.extraLines) ? sale.extraLines : [],
          pointsEarned: sale.pointsEarned ?? null,
          pointsBalance: sale.pointsBalance ?? null,
          pointsExpiring: sale.pointsExpiring ?? null,
          pointsExpireAt: sale.pointsExpireAt ?? null,
          promotionNotes: sale.promotionNotes ?? [],
          boardGameTimeNotes: sale.boardGameTimeNotes ?? [],
        }))
      );
    } catch {}
  }

  async function dispatchScan(code: string, source: ScanSource, size?: string | null) {
    const context = resolveScanContext({
      tab,
      lookupMode,
      blindReturnOpen: blindOpen,
      hasPendingSale: hasPendingOrderWrite,
      busy: busy || stockReceiving,
      blockingOverlayOpen: blockingOverlayOpen || (source === "hid" && cameraModalOpen),
    });
    const trimmed = code.trim();
    if (!trimmed) return;
    if (context === "DISABLED") {
      setNotice({ type: "error", text: posText("พักการสแกนระหว่างทำรายการสำคัญ/เปิดหน้าต่างซ้อน กรุณาปิดให้เรียบร้อยก่อน") });
      return;
    }
    if (context === "RETURN_RECEIPT") {
      setRecentSalesQuery(trimmed);
      setRecentOpen(true);
      await loadRecentReceipts(trimmed);
      return;
    }
    if (context === "STOCK_RECEIVE") {
      await handleStockScan(trimmed);
      return;
    }
    const mode = context === "PRODUCT_LOOKUP" ? "lookup" : "sale";
    await handleScan(trimmed, size, mode, source === "manual");
  }
  scanHandlerRef.current = dispatchScan;

  useEffect(() => {
    const scanner = session?.device.scanner;
    const config = {
      ...DEFAULT_KEYBOARD_WEDGE_CONFIG,
      mode: scanner?.mode ?? "FOCUS",
      prefixKey: scanner?.prefixKey ?? "F9",
      suffixKey: scanner?.suffixKey ?? "Enter",
      maxGapMs: scanner?.maxGapMs ?? 80,
    };
    keyboardWedgeStateRef.current = IDLE_KEYBOARD_WEDGE_STATE;
    setHidCapturing(false);
    if (config.mode !== "PREFIX") return;

    function onScannerKey(event: KeyboardEvent) {
      const result = consumeKeyboardWedgeKey(
        keyboardWedgeStateRef.current,
        event,
        config,
        performance.now()
      );
      keyboardWedgeStateRef.current = result.state;
      setHidCapturing(result.state.phase !== "IDLE");
      if (result.capture) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
      if (result.completedCode) enqueueScan(result.completedCode, "hid");
    }
    window.addEventListener("keydown", onScannerKey, true);
    return () => window.removeEventListener("keydown", onScannerKey, true);
  }, [
    enqueueScan,
    session?.device.scanner?.mode,
    session?.device.scanner?.prefixKey,
    session?.device.scanner?.suffixKey,
    session?.device.scanner?.maxGapMs,
  ]);

  useEffect(() => {
    if (!token) return;
    const timer = window.setTimeout(() => {
      void loadRecentReceipts(recentSalesQuery);
    }, recentSalesQuery.trim() ? 160 : 0);
    return () => window.clearTimeout(timer);
  }, [recentSalesQuery, token]);

  useEffect(() => {
    if (!token) {
      setSearchResults([]);
      setSearching(false);
      return;
    }
    const q = searchTerm.trim();
    if (q.length < 2) {
      setSearchResults([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    void (async () => {
      try {
        const res = await fetch(`/api/pos/search?q=${encodeURIComponent(q)}`, {
          headers: authHeaders,
          cache: "no-store",
        });
        const data = await res.json().catch(() => ({ items: [] }));
        if (cancelled) return;
        setSearchResults(Array.isArray(data?.items) ? data.items : []);
      } catch {
        if (!cancelled) setSearchResults([]);
      } finally {
        if (!cancelled) setSearching(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [searchTerm, token, authHeaders]);

  function resetToSimpleCash() {
    setSplitMode(false);
  }

  // ไม่ generic ตั้งใจ — focusCashierOrPin() ต้องเลือกระหว่าง ref ของ <select> กับ
  // <input> ที่ runtime (แล้วแต่ว่าขาดช่องไหน) ผูก T เดียวจากค่าที่เลือกด้วย ternary
  // ไม่ได้เพราะเป็นคนละชนิด element กัน — current เป็น readonly จึง covariant ลง
  // HTMLElement ได้ปลอดภัยอยู่แล้วโดยไม่ต้องพึ่ง generic
  function focusLater(ref: { current: HTMLElement | null }) {
    window.requestAnimationFrame(() => {
      const field = ref.current;
      if (!field) return;
      field.setAttribute("aria-invalid", "true");
      field.focus();
    });
  }

  function clearInvalidField(event: { target: EventTarget }) {
    if (event.target instanceof HTMLElement) {
      event.target.removeAttribute("aria-invalid");
    }
  }

  // ผู้ขาย+PIN แถบบนเป็นด่านแรกของ 13+ แอ็กชัน — รวมไว้ที่เดียวกันหนึ่งจุด
  // ไม่งั้นแก้ที่หนึ่งแล้วอีก 12 จุดยังลืมโฟกัสให้เหมือนเดิม
  function focusCashierOrPin() {
    focusLater(cashierId ? pinRef : cashierSelectRef);
  }

  function changeQty(key: string, delta: number) {
    if (hasPendingOrderWrite) return;
    setCart((cur) =>
      cur
        .map((l) => (l.key === key ? { ...l, packQty: l.packQty + delta } : l))
        .filter((l) => l.packQty > 0)
    );
  }

  function addHitWithModifiers(hit: ScanHit, modifierCodes: string[] = []) {
    const normalized = Array.from(new Set(
      modifierCodes.map((code) => code.trim().toUpperCase()).filter(Boolean)
    )).sort();
    const lineHit: ScanHit & { modifierCodes: string[] } = { ...hit, modifierCodes: normalized };
    setCart((current) => addScanHitToCart(current, lineHit, cartLineKey(hit, normalized)));
  }

  function chooseModifiers(hit: ScanHit) {
    if ((hit.modifiers?.length ?? 0) === 0) {
      addHitWithModifiers(hit);
      return;
    }
    setModifierHit(hit);
    setSelectedModifierCodes([]);
  }

  function updatePayment(id: string, patch: Partial<PosPaymentDraft>) {
    if (hasPendingOrderWrite) return;
    setPayments((cur) => cur.map((payment) => (payment.id === id ? { ...payment, ...patch } : payment)));
  }

  // แก้ "ยอดที่แบ่งให้วิธีนี้" ของช่องทางหนึ่ง เมื่อบิลแบ่งจ่ายพอดี 2 ช่องทาง — ลดยอดของอีก
  // ช่องทางให้เท่ากับยอดที่เหลืออัตโนมัติ ไม่งั้นแคชเชียร์ต้องนั่งคิดลบเองว่าอีกช่องควรเหลือเท่าไร
  // (เคสจริง: เงินสด 358 ค้างจากตอนยังเป็นช่องทางเดียว + QR 100 ที่เพิ่งเพิ่ม = รวมเกินยอดบิล)
  function updatePaymentAmount(id: string, value: string) {
    if (hasPendingOrderWrite) return;
    setPayments((cur) => rebalanceSplitPayments(
      cur.map((payment) => (payment.id === id ? { ...payment, amount: value } : payment)),
      id,
      amountDue,
    ));
  }

  // จ่ายวิธีเดียวที่ไม่ใช่เงินสด: ยอดต้องเท่ายอดบิลเสมอ และยอดบิลขยับได้ตลอด
  // (ยิงของเพิ่ม/ปัดเศษเปลี่ยน) — ปล่อยให้ค้างค่าเก่าคือบิลโดน PAYMENT_MISMATCH
  useEffect(() => {
    if (payments.length !== 1) return;
    const only = payments[0];
    if (only.method === "CASH") return;
    const want = amountDue > 0 ? String(amountDue) : "";
    if (only.amount !== want) updatePayment(only.id, { amount: want });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [amountDue, payments]);

  function addPaymentRow() {
    if (hasPendingOrderWrite) return;
    // ออกจากฟอร์มย่อทันทีที่จะจ่ายผสม — ต้องเห็นยอดของแต่ละวิธี
    setSplitMode(true);
    setPayments((cur) => appendSplitPaymentRow(
      cur,
      amountDue,
      `pay-${Date.now()}-${cur.length + 1}`,
    ));
  }

  function removePaymentRow(id: string) {
    if (hasPendingOrderWrite) return;
    setPayments((cur) => {
      if (cur.length <= 1) return cur;
      const next = cur.filter((payment) => payment.id !== id);
      // ลบจนเหลือวิธีเดียว = เลิกจ่ายผสม แป้นเงินสดกลับมาเองถ้าเหลือเงินสด
      if (next.length === 1) setSplitMode(false);
      return next;
    });
  }

  function updateReturnDraft(orderId: string, orderItemId: string, qty: number, maxQty: number) {
    setReturnDrafts((cur) => ({
      ...cur,
      [orderId]: {
        ...(cur[orderId] ?? {}),
        [orderItemId]: Math.max(0, Math.min(maxQty, qty)),
      },
    }));
  }

  function getPartialRefundPreview(row: Receipt): number {
    const draft = row.orderId ? returnDrafts[row.orderId] ?? {} : {};
    const selectedById = new Map(
      selectedReturnLines(row.lines, draft).map((line) => [line.orderItemId, line.packQty])
    );
    const gross = row.lines.reduce((sum, line) => sum + line.packQty * line.packPrice, 0);
    const netRatio = gross > 0 ? Math.min(1, row.total / gross) : 0;
    return row.lines.reduce((sum, line) => {
      const qty = line.orderItemId ? Number(selectedById.get(line.orderItemId) ?? 0) : 0;
      const unit = line.packQty > 0 ? line.packPrice : 0;
      return sum + qty * unit * netRatio;
    }, 0);
  }

  function buildReturnNote(orderId: string): string | null {
    const reasonCode = (returnReasonCodes[orderId] ?? "").trim();
    const note = (returnNotes[orderId] ?? "").trim();
    if (!reasonCode || !note) return null;
    return `[${reasonCode}] ${note}`;
  }

  // มีฟอร์มคืนสินค้ากางได้ทีละใบ (returnPanelOrderId) — ref คู่นี้จึงชี้ไปที่ช่องของ
  // ใบที่กำลังเปิดอยู่เสมอ ไม่ต้องมี ref แยกต่อบิล
  function focusMissingReturnReason(orderId: string) {
    if (!(returnReasonCodes[orderId] ?? "").trim()) focusLater(returnReasonSelectRef);
    else focusLater(returnNoteInputRef);
  }

  function ensureReturnOperatorReady(actionLabel: string): boolean {
    if (busy) return false;
    if (!cashierId || !pin) {
      setNotice({
        type: "error",
        text: posText("เลือกพนักงานและใส่ PIN ก่อน{v0}", { v0: actionLabel }),
      });
      focusCashierOrPin();
      return false;
    }
    return true;
  }

  function getReturnPaymentLabel(receipt: Receipt, languageMode: ReceiptLanguageMode = "th"): string | null {
    const refunds = Array.isArray(receipt.refunds) ? receipt.refunds : [];
    if (!refunds.length) return null;
    const labels = [...new Set(refunds.map((refund) =>
      posPaymentMethodLabel(refund.method, languageMode)
    ))];
    return labels.length === 1
      ? `${receiptLabel(languageMode, "คืน", "Refund via")} ${labels[0]}`
      : receiptLabel(languageMode, "คืนหลายช่องทาง", "Multiple refund methods");
  }

  function returnIdempotencyKey(
    row: Receipt,
    mode: "FULL" | "PARTIAL",
    lines: Array<{ orderItemId: string; packQty: number }> = [],
    preferredRefundMethod: string | null = null
  ) {
    const baseline = row.lines.map((line) => `${line.orderItemId ?? 0}:${line.returnedPackQty ?? 0}`).join(",");
    const payload = `${row.orderId}:${mode}:${baseline}:${lines.map((line) => `${line.orderItemId}:${line.packQty}`).join(",")}:${preferredRefundMethod ?? "AUTO"}`;
    let hash = 2166136261;
    for (let i = 0; i < payload.length; i += 1) {
      hash ^= payload.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return `pos-return-${row.orderId}-${mode}-${(hash >>> 0).toString(36)}`;
  }

  function buildReturnReceiptLines(
    row: Receipt,
    returnedItems: Array<{ orderItemId: string; packQty: number; refundAmount: number }>
  ): CartLine[] {
    const returnedById = new Map(returnedItems.map((item) => [String(item.orderItemId), item]));
    return row.lines.flatMap((line) => {
      const returned = line.orderItemId ? returnedById.get(line.orderItemId) : null;
      const packQty = Number(returned?.packQty ?? 0);
      if (!returned || packQty <= 0) return [];
      // ใบรับคืนแสดงมูลค่าที่คืนจริงของบรรทัด ไม่ใช่ราคาป้ายบนใบขายเดิม
      // จึงไม่มีภาพว่า "คืน 1,000 แต่จ่าย 900" เมื่อบิลเดิมได้ราคาส่ง/ส่วนลด
      return [{
        ...line,
        packQty,
        packPrice: Number(returned.refundAmount ?? 0) / packQty,
      }];
    });
  }

  function openReturnEventReceipt(row: Receipt, event: ReceiptReturnEvent) {
    const refunds: NonNullable<Receipt["refunds"]> = event.refunds.map((refund) => ({
      id: refund.id,
      paymentId: refund.paymentId,
      method: refund.method,
      amount: refund.amount,
      status: refund.status,
      externalRef: refund.externalRef,
      posReturnId: event.id,
      returnMode: event.returnMode,
      returnNote: event.note,
      returnedAt: event.returnedAt,
    }));
    const returnReceipt: Receipt = {
      ...row,
      docNo: event.creditNoteNo ?? null,
      referenceDocNo: row.docNo ?? row.orderId ?? null,
      receiptType: "return",
      returnReason: event.note,
      refundTotal: event.refundAmount,
      lines: buildReturnReceiptLines(row, event.items),
      tendered: null,
      change: null,
      roundingAmount: null,
      at: new Date(event.returnedAt).toLocaleString("th-TH"),
      atIso: event.returnedAt,
      cashier: event.returnedByName ?? row.cashier,
      paymentRef: null,
      payments: [],
      refunds,
    };
    setReceipt(returnReceipt);
    setReceiptModalOpen(true);
    window.localStorage.setItem(LAST_RECEIPT_KEY, JSON.stringify(returnReceipt));
  }

  /** ประกอบใบเสร็จเป็นไบต์ ESC/POS จาก receipt ที่ค้างอยู่บนจอ */
  /**
   * `Receipt` (state ของหน้านี้) → `ReceiptPayload` ก้อนเดียวที่ป้อนทั้งกระดาษบนจอ
   * (`<ReceiptPaper/>`) และไบต์ที่ส่งเข้าเครื่องพิมพ์ (`buildReceipt`)
   *
   * เดิมใบเสร็จบนจอเป็น JSX ~230 บรรทัดที่ประกอบเอง แยกจาก payload ของเครื่องพิมพ์
   * ผลคือ **สองใบไม่ตรงกันจริง**: จอบอกวิธีชำระทีละช่องทาง กระดาษบอกแค่ "จ่ายหลายวิธี" ·
   * จอบอกว่าเงินคืนไปทางไหนและยังรอยืนยันไหม กระดาษเงียบสนิท · จอมีบรรทัดปัดเศษเงินสด
   * ของร้านที่ยังไม่จด VAT กระดาษไม่มี · ตอนนี้ทั้งสองอ่านจากฟังก์ชันนี้ตัวเดียว
   */
  function receiptPayloadOf(r: Receipt): ReceiptPayload {
    const nonSaleReceipt = Boolean(r.receiptType && r.receiptType !== "sale");
    const lines: ReceiptLine[] = r.lines.map((l) => ({
      name: l.receiptName + (l.size && l.size !== "-" ? ` (${l.size})` : ""),
      qty: l.packQty,
      amount: l.packPrice * l.packQty,
    }));
    const receiptExtraLines: ReceiptLine[] = (r.extraLines ?? []).map((line) => ({
      name: line.label,
      qty: line.qty,
      amount: line.amount,
    }));
    const salePayments = r.payments.length > 0 ? r.payments : [{
      method: "CASH",
      label: r.paymentLabel,
      amount: r.total,
      ref: r.paymentRef,
      tendered: r.tendered,
      change: r.change,
    }];
    return ({
      taxRequestUrl: nonSaleReceipt ? null : r.taxRequestUrl ?? null,
      languageMode: receiptLanguageMode,
      storeName: r.storeName ?? session?.location?.name ?? "",
      storeAddress: session?.store?.address ?? null,
      storePhone: session?.store?.phone ?? null,
      storeLogoUrl: session?.store?.logoUrl ?? null,
      locationId: r.saleLocationId ?? session?.location?.id ?? null,
      branchCode: r.branchCode ?? session?.location?.branchCode ?? null,
      taxId: r.taxId ?? session?.store?.taxId ?? null,
      posDeviceId: r.posDeviceId ?? session?.device.id ?? null,
      posNo: r.posLabel ?? session?.device.registeredPosNo ?? session?.device.code ?? null,
      shiftId: r.shiftId ?? null,
      vatIncluded: Boolean(session?.vat.registered),
      docTitle: receiptDocumentTitle(
        receiptLanguageMode,
        r.receiptType === "return" ? "return" : r.receiptType === "exchange" ? "exchange" : "sale",
        Boolean(session?.vat.registered)
      ),
      // ใบรับคืนไม่ใช่ใบลดหนี้ แม้จะรู้เลข CN ที่ออกคู่กันแล้วก็ตาม
      // แยกเลขเอกสารและใช้เลขบิลขายเดิมเป็น barcode เพื่อให้สแกนกลับมาค้นบิลได้จริง
      docNo: r.receiptType === "return" || r.receiptType === "exchange" ? null : r.docNo,
      orderId: r.orderId ?? null,
      relatedDocNo: r.receiptType === "return" ? r.docNo : null,
      referenceDocNo:
        r.receiptType === "return" || r.receiptType === "exchange"
          ? (r.referenceDocNo ?? r.docNo)
          : null,
      // ⚠️ เคยต่างกันสองที่: จอสแกน `billNo ?? receiptNo ?? docNo` กระดาษสแกน `docNo`
      // วันนี้สามค่านี้ถูกตั้งเท่ากันตอนปิดการขาย จึงยังไม่เคยต่างจริง แต่การมีสองกฎแปลว่า
      // วันไหนแยกกันเมื่อไร สแกนจากกระดาษกับจากจอจะไปเจอคนละบิล — ใช้กฎที่กันเหนียวกว่า
      barcodeValue:
        r.receiptType === "return" || r.receiptType === "exchange"
          ? (r.referenceDocNo ?? r.billNo ?? r.receiptNo ?? r.docNo)
          : (r.billNo ?? r.receiptNo ?? r.docNo),
      at: receiptAt(r),
      cashier: r.cashier,
      billNo: (!r.receiptType || r.receiptType === "sale")
        ? (r.billNo ?? r.receiptNo ?? r.docNo ?? "—")
        : null,
      notes: r.receiptType === "return"
        ? [receiptText("มูลค่ารายการ = ยอดคืนจริงหลังเฉลี่ยส่วนลดจากบิลเดิม", "Item value = actual refund after prorating the original discount")]
        : (!r.receiptType || r.receiptType === "sale") && (r.discountLines ?? []).length > 0
          ? [receiptText("ราคาสินค้าเป็นราคาป้าย ณ ตอนขาย ส่วนลดแสดงแยกด้านล่าง", "Items show the sale-time list price; discounts appear below")]
          : null,
      returnReason: r.returnReason ?? null,
      roundingAmount: (!r.receiptType || r.receiptType === "sale")
        ? Number(r.roundingAmount ?? r.vat?.roundingAmount ?? 0)
        : null,
      refundLines: r.receiptType === "return"
        ? (Array.isArray(r.refunds) && r.refunds.length > 0
            ? r.refunds.map((refund) => ({
                label: posPaymentMethodLabel(refund.method, receiptLanguageMode),
                amount: refund.amount,
                ref: refund.externalRef,
                pending: refund.status === "PENDING",
              }))
            : [{ label: receiptText("ตามบิลเดิม", "original payment"), amount: r.refundTotal ?? 0 }])
        : null,
      payments: nonSaleReceipt ? null : salePayments.map((payment) => ({
        label: posPaymentMethodLabel(payment.method, receiptLanguageMode),
        amount: payment.amount,
        ref: payment.ref,
        tendered: payment.tendered,
        change: payment.change,
      })),
      lines: [...lines, ...receiptExtraLines],
      pickupQueueLabel: (!r.receiptType || r.receiptType === "sale") ? r.pickupQueueLabel ?? null : null,
      itemCount: r.lines.reduce((n, l) => n + l.packQty, 0)
        + receiptExtraLines.reduce((n, line) => n + line.qty, 0),
      total: r.refundTotal ?? r.total,
      tendered: nonSaleReceipt ? null : r.tendered,
      change: nonSaleReceipt ? null : r.change,
      paymentLabel: nonSaleReceipt
        ? getReturnPaymentLabel(r, receiptLanguageMode)
        : r.payments.length > 1
          ? receiptText("จ่ายหลายวิธี", "Multiple payment methods")
          : r.payments[0]
            ? posPaymentMethodLabel(r.payments[0].method, receiptLanguageMode)
            : null,
      // ใบรับคืน/ใบเตรียมเปลี่ยนไม่ใช่ใบกำกับของบิลนี้ — ยอด VAT ของบิลเดิมจะทำให้
      // เอกสารอ่านเหมือนเก็บ VAT ซ้ำ (ใบลดหนี้ออกแยกจาก taxDocuments.ts อยู่แล้ว)
      vat:
        r.receiptType && r.receiptType !== "sale"
          ? null
          : r.vat
            ? { ...r.vat, roundingAmount: Number(r.roundingAmount ?? r.vat.roundingAmount ?? 0) }
            : null,
      // ส่วนลด/แต้มพิมพ์เฉพาะใบขาย — ใบรับคืนมีใบลดหนี้ของตัวเองอยู่แล้ว
      discountLines: r.receiptType && r.receiptType !== "sale" ? null : (r.discountLines ?? null),
      promotionNotes: nonSaleReceipt ? null : r.promotionNotes ?? null,
      boardGameTimeNotes: nonSaleReceipt ? null : r.boardGameTimeNotes ?? null,
      member:
        (r.receiptType && r.receiptType !== "sale") || !r.memberNo
          ? null
          : {
              name: r.memberName ?? null,
              memberNo: r.memberNo ?? null,
              pointsEarned: r.pointsEarned ?? null,
              pointsBalance: r.pointsBalance ?? null,
              pointsExpiring: r.pointsExpiring ?? null,
              pointsExpireAt: r.pointsExpireAt ?? null,
            },
    });
  }
  function receiptToEscPos(r: Receipt) {
    return buildReceipt(receiptPayloadOf(r));
  }

  /**
   * หน้า POS เก็บใบเสร็จล่าสุดไว้ใน DOM และมีสรุปกะอยู่อีกส่วนหนึ่ง จึงต้องระบุ
   * print target ก่อนเปิด dialog ไม่เช่นนั้น stylesheet ของใบเสร็จจะซ่อนสรุปกะ
   * จนเหลือหน้าขาว หรือพิมพ์กระดาษสองชนิดทับกัน
   */
  function printBrowserTarget(target: "receipt" | "shift" | "test", shiftRootId?: string) {
    document.querySelectorAll("[data-pos-shift-print-root]").forEach((node) => {
      node.removeAttribute("data-pos-shift-print-root");
    });
    if (target === "shift") {
      const root = shiftRootId ? document.getElementById(shiftRootId) : null;
      if (!root) {
        setNotice({ type: "error", text: posText("ไม่พบสรุปกะสำหรับพิมพ์ กรุณากดดูสรุปกะอีกครั้ง") });
        return;
      }
      root.setAttribute("data-pos-shift-print-root", "");
    }
    document.body.setAttribute("data-pos-print-target", target);

    let fallbackTimer = 0;
    const cleanup = () => {
      document.body.removeAttribute("data-pos-print-target");
      document.querySelectorAll("[data-pos-shift-print-root]").forEach((node) => {
        node.removeAttribute("data-pos-shift-print-root");
      });
      if (fallbackTimer) window.clearTimeout(fallbackTimer);
    };
    window.addEventListener("afterprint", cleanup, { once: true });
    // รอให้ browser คำนวณ style จาก marker ก่อนเก็บ snapshot สำหรับ print preview
    //
    // ⚠️ **rAF ไม่ทำงานเลยเมื่อแท็บถูกซ่อนหรือพับไปหลัง** ซึ่งเกิดจริงบนแท็บเล็ตหน้าร้าน
    // ที่สลับแอปได้ตลอด · พึ่งตัวเดียว = กดพิมพ์แล้วเงียบไปเลยโดยไม่มีอะไรบอก
    // ใครถึงก่อนชนะ แต่ยิงครั้งเดียว ไม่งั้นได้ print dialog ซ้อนกันสองใบ
    let printed = false;
    const fire = () => {
      if (printed) return;
      printed = true;
      window.print();
    };
    window.requestAnimationFrame(fire);
    window.setTimeout(fire, 120);
    fallbackTimer = window.setTimeout(cleanup, 30_000);
  }

  /** Desktop uses its saved OS printer; browser keeps the existing USB/dialog path. */
  async function printReceipt(openDrawer = true) {
    if (receiptPrinter.disabled) return;
    try {
      if (await printDesktopReceipt()) {
        if (openDrawer && printerReady && isWebUsbSupported()) {
          try { await sendToPrinter(buildDrawerKick()); }
          catch { setNotice({ type: "error", text: posText("ส่งใบเสร็จเข้าคิวแล้ว แต่เปิดลิ้นชัก USB ไม่สำเร็จ") }); }
        }
        return;
      }
    } catch (cause) {
      setNotice({ type: "error", text: cause instanceof Error ? cause.message : posText("พิมพ์ใบเสร็จไม่สำเร็จ") });
      return;
    }
    if (!receipt || !isWebUsbSupported() || !printerReady) {
      printBrowserTarget("receipt");
      return;
    }
    try {
      await sendToPrinter(receiptToEscPos(receipt));
      if (openDrawer) await sendToPrinter(buildDrawerKick());
    } catch (e: any) {
      // เครื่องพิมพ์มีปัญหาไม่ควรทำให้ขายไม่ได้ — บอกแล้วเปิด dialog ให้แทน
      setNotice({ type: "error", text: posText("พิมพ์ผ่านเครื่องไม่สำเร็จ: {v0}", { v0: String(e?.message ?? e) }) });
      printBrowserTarget("receipt");
    }
  }

  // FOCUS mode ยังต้องมีช่องรับโดยตรง; PREFIX mode ไม่พึ่ง focus แต่คงพฤติกรรม
  // นี้ไว้ให้เครื่องเดิมและการพิมพ์รหัสด้วยมือ
  // imagePreview อยู่ใน deps เพื่อ "คืน" โฟกัสตอนปิดรูป — ตอนเปิดเงื่อนไขเป็นเท็จ
  // จึงไม่แย่งโฟกัสกลับไปที่ช่องยิงขณะรูปยังบังจออยู่
  useEffect(() => {
    if (tab === "sell" && !receiptModalOpen && !imagePreview) scanRef.current?.focus();
    if (tab === "stock" && !receiptModalOpen && !imagePreview) stockScanRef.current?.focus();
  }, [tab, receiptModalOpen, imagePreview]);

  // shortcut ที่แสดงบนปุ่มต้องทำงานจริง: F2 พักบิล, F5 สลับโหมดเช็คของ.
  // ปิดไว้เมื่อ dialog เปิดเพื่อไม่ให้คีย์เดียวทำงานทะลุกล่องยืนยัน/ใบเสร็จ.
  useEffect(() => {
    function onSaleShortcut(event: KeyboardEvent) {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      if (event.key === "F2") {
        // แท็บคืนใช้ตะกร้าเดียวกันเก็บของที่ลูกค้านำมาคืน — F2 จึงทำงานเฉพาะแท็บขายที่มีปุ่มให้เห็น
        if (tab !== "sell" || busy || (cart.length === 0 && openItems.length === 0) || hasPendingOrderWrite) return;
        event.preventDefault();
        setParkOpen(true);
        return;
      }
      if (event.key === "F5") {
        if (tab !== "sell") return;
        event.preventDefault();
        setLookupMode((current) => !current);
        setLookup(null);
        scanRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onSaleShortcut, true);
    return () => window.removeEventListener("keydown", onSaleShortcut, true);
  }, [busy, cart.length, openItems.length, hasPendingOrderWrite, tab]);

  // แคชเชียร์คุมจอด้วยคีย์บอร์ดมือเดียว — Enter พิมพ์ / Esc ปิด
  // ดักแบบ capture เพราะช่องยิงบาร์โค้ดอาจยังโฟกัสค้างอยู่หลังบิล ถ้าปล่อยผ่าน
  // การยิงของชิ้นถัดไปตอน modal เปิดอยู่จะทั้งเพิ่มลงตะกร้าและสั่งพิมพ์พร้อมกัน
  useEffect(() => {
    if (!receiptModalOpen) return;
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Enter" && e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") setReceiptModalOpen(false);
      else void printReceipt(false);
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [receiptModalOpen, receipt, printerReady, receiptPrinter.disabled]);

  // Esc ปิดกล่องสมัครสมาชิก — ทางเดียวคู่กับปุ่ม ✕ (แตะฉากหลังปิดไม่ได้โดยตั้งใจ:
  // จอทัชโดนขอบง่ายมาก และการปิดจะทิ้งเบอร์ที่พิมพ์ค้างไว้ทั้งหมด)
  // ดักแบบ capture เหมือนกล่องใบเสร็จ เพราะช่องยิงบาร์โค้ดอาจโฟกัสค้างอยู่
  useEffect(() => {
    if (!enrollOpen) return;
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setEnrollOpen(false);
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [enrollOpen]);

  // Esc ปิดกล่องพักบิล โดยไม่แตะตะกร้า
  useEffect(() => {
    if (!parkOpen) return;
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      closeParkDialog();
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parkOpen]);

  // Esc ปิดรูปสินค้า — ต่างจากกล่องสมัครสมาชิกตรงที่แตะฉากหลังปิดได้ด้วย
  // เพราะรูปไม่มีอะไรที่พิมพ์ค้างให้เสีย และมีลูกค้ายืนรออยู่ตรงหน้า
  useEffect(() => {
    if (!imagePreview) return;
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setImagePreview(null);
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [imagePreview]);

  // เปิด/ปิดกล้องตาม modal — เจอโค้ดแรกแล้วปิด modal + ยิงเข้า handleScan
  // เหมือนพิมพ์เอง ไม่มีทางพิเศษ ไม่งั้นราคา/สต็อกจะหลุด "server เป็นคนคิดเท่านั้น"
  useEffect(() => {
    if (!cameraModalOpen) return;
    let cancelled = false;
    let handle: { stop: () => void } | null = null;
    setCameraPreparing(needsDecoderDownload());
    (async () => {
      if (!cameraVideoRef.current) return;
      const h = await startCameraScan({
        video: cameraVideoRef.current,
        onDetect: (code) => {
          if (cancelled) return;
          cancelled = true; // กันเฟรมถัดไปยิงซ้ำก่อน modal จะปิดจริง
          setCameraModalOpen(false);
          enqueueScan(code, "camera");
        },
        onError: (message) => {
          if (!cancelled) setCameraError(message);
        },
      });
      if (!cancelled) setCameraPreparing(false);
      if (cancelled) h.stop();
      else handle = h;
    })();
    return () => {
      cancelled = true;
      handle?.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraModalOpen]);

  /** เปิดลิ้นชักโดยไม่พิมพ์ซ้ำ — ใช้ตอนหยิบเงินทอนเพิ่มหลังปิดบิลไปแล้ว */
  async function openCashDrawer() {
    try {
      await sendToPrinter(buildDrawerKick());
    } catch (e: any) {
      setNotice({ type: "error", text: posText("เปิดลิ้นชักไม่สำเร็จ: {v0}", { v0: String(e?.message ?? e) }) });
    }
  }

  const printerTestPage: PrinterTestPage = {
    title: posText("ใบทดสอบเครื่องพิมพ์ ไม่ใช่ใบเสร็จ"),
    lines: [
      posText("เครื่องขาย: {v0}", { v0: session?.device.code ?? "-" }),
      posText("ภาษาไทย: กขค น้ำ ที่นี่ ผู้ใหญ่"),
      "English: ABC abc 0123456789",
      posText("ไม่มีการขาย ไม่ตัดสต็อก และไม่นับในยอดกะ"),
    ],
  };

  /** พิมพ์ทดสอบโดยไม่แตะบิล สต็อก กะ หรือลิ้นชัก — บอกได้แค่ว่าส่งคำสั่งแล้ว กระดาษออกหรือไม่ต้องดูที่เครื่อง */
  async function printTestPage() {
    if (!isWebUsbSupported() || !printerReady) {
      printBrowserTarget("test");
      setNotice({ type: "ok", text: posText("เปิดหน้าต่างพิมพ์ใบทดสอบแล้ว เลือกเครื่องพิมพ์ แล้วดูว่ากระดาษออกครบและอ่านได้") });
      return;
    }
    try {
      await sendToPrinter(buildPrinterTestPage(printerTestPage));
      setNotice({ type: "ok", text: posText("ส่งใบทดสอบไปที่เครื่องพิมพ์แล้ว ดูว่ากระดาษออกครบและอ่านได้") });
    } catch (e: any) {
      setNotice({ type: "error", text: posText("พิมพ์ใบทดสอบไม่สำเร็จ: {v0}", { v0: String(e?.message ?? e) }) });
    }
  }

  async function setupPrinter() {
    try {
      const d = await requestPrinter();
      setPrinterReady(Boolean(d));
      if (d) setNotice({ type: "ok", text: posText("เชื่อมเครื่องพิมพ์แล้ว: {v0}", { v0: d.productName ?? "USB printer" }) });
    } catch (e: any) {
      setNotice({ type: "error", text: String(e?.message ?? e) });
    }
  }

  async function shiftAction(action: "open" | "close") {
    if (!cashierId || !pin || busy) return;
    if (action === "open" && !openingFloat.trim()) {
      setNotice({ type: "error", text: posText("ใส่เงินตั้งต้นในลิ้นชัก") });
      focusLater(openingFloatRef);
      return;
    }
    if (action === "close" && !countedCash.trim()) {
      setNotice({ type: "error", text: posText("ใส่จำนวนเงินที่นับได้") });
      focusLater(countedCashRef);
      return;
    }
    // "1,000" is how people write it. Number() reads that as NaN, which JSON sends as null.
    const drawerAmount = Number((action === "open" ? openingFloat : countedCash).replace(/[,\s]/g, ""));
    if (!Number.isFinite(drawerAmount) || drawerAmount < 0) {
      setNotice({ type: "error", text: posText("จำนวนเงินไม่ถูกต้อง ใส่เป็นตัวเลข เช่น 1000") });
      focusLater(action === "open" ? openingFloatRef : countedCashRef);
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/pos/shift", {
        method: "POST",
        headers: { ...authHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          action,
          userId: cashierId,
          pin,
          openingFloat: action === "open" ? drawerAmount : undefined,
          countedCash: action === "close" ? drawerAmount : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({
          type: "error",
          text: data?.status === "PENDING_REFUNDS"
            ? posText("ยังปิดกะไม่ได้: มีรายการคืนเงินจริงค้าง {v0} รายการ รวม ฿{v1}", { v0: data.count, v1: baht(Number(data.amount ?? 0)) })
            : data?.status === "PENDING_EXPENSES"
              ? posText("ยังปิดกะไม่ได้: มีเงินเบิกซื้อที่ยังไม่ปิดยอด {v0} รายการ รวม ฿{v1}", { v0: data.count, v1: baht(Number(data.amount ?? 0)) })
            : data?.error ?? data?.reason ?? `HTTP ${res.status}`,
        });
      } else if (action === "close" && data.status === "CLOSED") {
        const v = data.shift?.cashVariance ?? 0;
        setNotice({
          type: v === 0 ? "ok" : "error",
          text: posText("ปิดกะแล้ว · ควรมี ฿{v0} นับได้ ฿{v1} · {v2}", { v0: baht(data.shift.expectedCash), v1: baht(data.shift.countedCash), v2: v === 0 ? posText("ตรงพอดี") : v > 0 ? posText("เกิน ฿{v0}", { v0: baht(v) }) : posText("ขาด ฿{v0}", { v0: baht(Math.abs(v)) }) }),
        });
        setCountedCash("");
        await loadShiftReport(data.shift.id);
        void loadShiftHistory();
      } else {
        setNotice({ type: "ok", text: action === "open" ? posText("เปิดกะแล้ว") : posText("ปิดกะแล้ว") });
        setOpeningFloat("");
      }
      await loadSession();
    } catch (e: any) {
      setNotice({ type: "error", text: String(e?.message ?? e) });
    } finally {
      setBusy(false);
    }
  }

  async function refreshCartPricingBeforePay(options: { announce?: boolean } = {}): Promise<boolean> {
    const refreshed = await Promise.all(cart.map(async (line): Promise<CartLine> => {
      const params = new URLSearchParams({
        code: line.scaleBarcode ?? line.sku,
        size: line.size,
        packCode: line.packCode,
      });
      const res = await fetch(`/api/pos/scan?${params.toString()}`, {
        headers: authHeaders,
        cache: "no-store",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error ?? posText("ตรวจราคาล่าสุดของ {v0} ไม่สำเร็จ", { v0: line.receiptName }));
      }
      const latest = data as ScanHit;
      const allowedModifiers = new Set((latest.modifiers ?? []).map((modifier) => modifier.code));
      const unavailableModifier = (line.modifierCodes ?? []).find((code) => !allowedModifiers.has(code));
      if (unavailableModifier) {
        throw new Error(posText("ตัวเลือก {v0} ของ {v1} ถูกปิดแล้ว กรุณาลบรายการและเพิ่มใหม่", { v0: unavailableModifier, v1: line.receiptName }));
      }
      return {
        ...line,
        ...latest,
        packQty: line.packQty,
        key: line.key,
        serials: line.serials,
      };
    }));

    const pricingChanged = refreshed.some(
      (line, index) => cartPricingSignature(line) !== cartPricingSignature(cart[index])
    );
    if (!pricingChanged) return false;

    setCart(refreshed);
    setMemberPreview(null);
    setMemberPreviewAppliedKey(null);
    setPayments([{ id: "pay-1", method: "CASH", amount: "", tendered: "", ref: "" }]);
    resetToSimpleCash();
    if (options.announce !== false) {
      setNotice({
        type: "error",
        text: posText("ราคา ขั้นราคาส่ง หรือโปรโมชันมีการเปลี่ยนแปลง · อัปเดตยอดล่าสุดแล้ว กรุณาตรวจและรับเงินใหม่"),
      });
    }
    return true;
  }

  async function pay() {
    if (!session?.shift || (cart.length === 0 && openItems.length === 0 && !boardGameCheckout) || !cashierId || !pin || busy) return;
    if (blindOpen) {
      setNotice({ type: "error", text: posText("กำลังอยู่ในโหมดคืนไม่มีใบเสร็จ — ต้องยืนยันคืนหรือยกเลิกรายการนี้ก่อนขาย") });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const savedAttempt = (() => {
        if (!hasPendingSale) return null;
        try { return JSON.parse(window.localStorage.getItem(PENDING_SALE_KEY) ?? "null"); } catch { return null; }
      })();
      const releaseAttempt = () => {
        window.localStorage.removeItem(PENDING_SALE_KEY);
        setHasPendingSale(false);
      };
      let data: any = null;
      if (savedAttempt?.body) {
        // ถามผลของคีย์เดิมก่อนเสมอ: คำตอบไม่ขึ้นกับว่าใครยืนอยู่หรือกะไหนเปิดอยู่
        const earlier = await lookUpAttempt(savedAttempt.body);
        if (earlier.error) { setNotice({ type: "error", text: earlier.error }); return; }
        if (earlier.status === "SOLD") data = earlier.data;
        else if (savedAttempt.body.shiftId !== session.shift.id) {
          // Paid but not finished: keep the key until a manager completes or cancels that order.
          const unpaid = earlier.status === "NONE" || earlier.data?.orderStatus === "PENDING";
          if (unpaid) releaseAttempt();
          setNotice({ type: "error", text: unpaid
            ? posText("รายการจากกะก่อนยังไม่ได้บันทึกรับเงิน ตรวจรายการในตะกร้าแล้วทำรายการใหม่")
            : posText("บิล #{v0} จากกะก่อนรับเงินแล้วแต่ยังปิดไม่เสร็จ ห้ามรับเงินซ้ำ ให้ผู้จัดการตรวจออร์เดอร์นี้", { v0: String(earlier.data?.orderId ?? "").slice(0, 8).toUpperCase() }) });
          return;
        } else if (askForAttemptPerson(savedAttempt.body)) return;
      }
      let confirmedMemberPreview = memberPreview;
      // บิลใหม่ต้องอ่านราคา/ขั้นราคา/โปรล่าสุดก่อนรับเงิน ส่วนบิล recovery ต้องยิง
      // body+idempotency key เดิมเท่านั้นเพื่อถามผลของรายการเดิม ห้ามเปลี่ยนตะกร้ากลางทาง
      if (!savedAttempt?.body && await refreshCartPricingBeforePay()) return;
      // ของในแท็บบอร์ดเกมอาจถูกเพิ่มจากอีกเครื่องหลังจอเปิดอยู่ และราคาส่ง/โปร/คูปอง
      // คิดจากสินค้าในแท็บรวมกับตะกร้าหน้าเครื่อง จึงต้อง quote ผ่าน transaction เดียวกับ
      // ตอนขายอีกครั้งก่อนรับเงิน ไม่ใช้ยอด preview เก่าที่ค้างอยู่บนจอ
      if (!savedAttempt?.body && boardGameCheckout) {
        const previewResponse = await fetch("/api/pos/member/preview", {
          method: "POST",
          headers: { ...authHeaders, "content-type": "application/json" },
          body: JSON.stringify(memberPreviewRequestBody),
        });
        const latestPreview = await previewResponse.json().catch(() => null) as MemberPreview | null;
        if (!previewResponse.ok || !latestPreview || latestPreview.status !== "READY" || latestPreview.amountDue == null) {
          setNotice({
            type: "error",
            text: latestPreview?.reason || latestPreview?.couponError || posText("ตรวจยอดบิลบอร์ดเกมล่าสุดไม่สำเร็จ"),
          });
          return;
        }
        const pricingSignature = (value: MemberPreview | null) => JSON.stringify({
          amountDue: value?.amountDue ?? null,
          subtotal: value?.subtotal ?? null,
          totalDiscount: value?.totalDiscount ?? null,
          pointsUsed: value?.pointsUsed ?? null,
        });
        const pricingChanged = pricingSignature(latestPreview) !== pricingSignature(memberPreview);
        confirmedMemberPreview = latestPreview;
        setMemberPreview(latestPreview);
        setMemberPreviewAppliedKey(memberPreviewRequestKey);
        if (pricingChanged) {
          setPayments([{ id: "pay-1", method: "CASH", amount: "", tendered: "", ref: "" }]);
          resetToSimpleCash();
          setNotice({
            type: "error",
            text: posText("ยอดสินค้า ส่วนลด หรือเวลาเล่นมีการเปลี่ยนแปลง · อัปเดตยอดล่าสุดแล้ว กรุณาตรวจและรับเงินใหม่"),
          });
          return;
        }
      }
      const body = savedAttempt?.body
        ? repeatAttemptBody(savedAttempt.body, attemptPins())
        : {
        shiftId: session.shift.id,
        cashierUserId: cashierId,
        pin,
        idempotencyKey: `${session.device.code}-${session.shift.id.slice(0, 8)}-${crypto.randomUUID()}`,
        // สมาชิก (7.96) — server ตรวจซ้ำว่า id นี้เป็นลูกค้าของร้านนี้ และล็อกยอดแต้มใน tx
        customerId: member?.customerId ?? null,
        pointsToRedeem: confirmedMemberPreview?.pointsUsed ?? 0,
        couponCode: couponCode.trim() || null,
        // ส่วนลดมือ: server ตรวจ PIN + สิทธิ์ pos.discount.approve ซ้ำอีกชั้นเสมอ
        manualDiscount: approvedDiscount?.amount ?? 0,
        discountReason: approvedDiscount?.reason ?? null,
        discountApproverUserId: approvedDiscount?.approverId ?? null,
        discountApproverPin: approvedDiscount?.approverPin ?? null,
        pharmacyApprovedAssessmentId: pharmacyReviewLink?.status === "APPROVED"
          ? pharmacyReviewLink.assessmentId
          : null,
        // เภสัชกรอนุมัติที่เครื่อง (9.29) — server ตรวจ PIN + ใบอนุญาตซ้ำทุกครั้ง
        pharmacistAuthorizerUserId: pharmacistAuth?.userId ?? null,
        pharmacistAuthorizerPin: pharmacistAuth?.pin ?? null,
        pharmacistAuthorizationNote: pharmacistAuth?.note || null,
        // ขายเชื่อ (9.30) — server ตรวจสิทธิ์ ar.sell ของคนขายก่อน ถ้ามีเองก็ไม่ต้องใช้
        // สองช่องนี้เลย · ถ้าไม่มี ต้องมีผู้อนุมัติกด PIN (ตรวจกับฐานข้อมูลทุกครั้ง)
        creditApproverUserId: creditApproverId || null,
        creditApproverPin: creditApproverPin || null,
        // เคสในคิวที่ยังไม่อนุมัติ ถ้าเภสัชกรมาอนุมัติที่เครื่องแทน server ปิดเคสให้หลังขายจบ
        // ไม่ปิด = เคสค้างรอคิว แล้วถ้ามีคนไปกดอนุมัติทีหลังจะได้ใบอนุมัติที่ขายได้อีกใบ
        pharmacyReviewAssessmentId: pharmacyReviewLink?.status !== "APPROVED"
          ? pharmacyReviewLink?.assessmentId ?? null
          : null,
        boardGameBillingGroupId: boardGameCheckout?.id ?? null,
        // เลขคิวรับของ (10.111) — server ออกเลขหลังบิล commit แล้วเท่านั้น
        pickupQueue: pickupQueueActive,
        lines: cart.map((line) => ({
          sku: line.sku,
          size: line.size,
          packQty: line.packQty,
          packCode: line.packCode,
          scaleBarcode: line.scaleBarcode ?? null,
          modifierCodes: line.modifierCodes ?? [],
          // เลขเครื่อง (8.3) — ส่งเฉพาะที่กรอกไว้ server บังคับความครบเอง
          serials: line.serials?.length ? line.serials : undefined,
        })),
        openItems: openItems.map((item) => ({
          label: item.label.trim(), qty: Number(item.qty),
          unitAmount: Number(item.unitAmount), vatCategory: item.vatCategory,
        })),
        // ค่าบริการ/ค่าถุง (8.6) — ส่งเฉพาะแถวที่กรอกครบ
        extraLines: extraLines
          .map((x) => ({ label: x.label.trim(), unitAmount: Number(x.unitAmount) }))
          .filter((x) => x.label && Number.isFinite(x.unitAmount) && x.unitAmount > 0),
        payments: paymentSummary.normalized
          .filter((payment) => payment.numericAmount > 0)
          .map((payment) => ({
            method: payment.method,
            amount: payment.numericAmount,
            cashTendered: payment.method === "CASH" && payment.numericTendered > 0 ? payment.numericTendered : null,
            ref: payment.method !== "CASH" && payment.ref.trim() ? payment.ref.trim() : null,
          })),
      };
      if (!data) {
        // PIN ทั้งคนขายและผู้อนุมัติห้ามลง localStorage — เครื่องหน้าร้านเปิดค้างทั้งวัน
        // และ recovery record นี้อยู่ข้ามการรีโหลด (storableAttemptBody ตัดทุก PIN ออก)
        window.localStorage.setItem(
          PENDING_SALE_KEY,
          JSON.stringify({ body: storableAttemptBody(body), cart: buildParkedCartSnapshot(), payments, pharmacyReviewLink })
        );
        setHasPendingSale(true);
        const res = await fetch("/api/pos/sale", {
          method: "POST",
          headers: { ...authHeaders, "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        // body ว่าง/ไม่ใช่ JSON = เซิร์ฟเวอร์ไม่ได้ตอบให้จบ (route โยน error, proxy ตัด
        // กลางทาง, container ตาย) · res.json() ตรง ๆ จะโยน "Unexpected end of JSON
        // input" ซึ่งอ่านแล้วเข้าใจผิดว่าเป็นเน็ตของร้านเอง
        const rawBody = await res.text();
        try { data = rawBody ? JSON.parse(rawBody) : null; } catch { data = null; }
        // โยนต่อให้ catch ข้างล่างจัดการ: ไม่รู้ว่าบิลถูกสร้างหรือยัง → ต้องคงคีย์เดิมไว้
        if (data == null) throw new Error(posText("เซิร์ฟเวอร์ตอบกลับไม่ครบ (HTTP {v0})", { v0: res.status }));
        if (data.status !== "SOLD") {
          const refused = refusedAttempt({ status: data.status, httpStatus: res.status, repeated: Boolean(savedAttempt?.body) });
          const earlier = refused === "ASK" ? await lookUpAttempt(body) : null;
          if (earlier?.status === "SOLD") data = earlier.data;
          else if (refused === "RELEASE" || earlier?.status === "NONE") releaseAttempt();
        }
      }
      const soldBy = body.cashierUserId;
      if (data.status === "SOLD") {
        const receiptPayments = paymentSummary.normalized
          .filter((payment) => payment.numericAmount > 0)
          .map((payment) => ({
            method: payment.method,
            label: posPaymentMethodLabel(payment.method),
            amount: payment.numericAmount,
            ref: payment.method !== "CASH" && payment.ref.trim() ? payment.ref.trim() : null,
            tendered: payment.method === "CASH" && payment.numericTendered > 0 ? payment.numericTendered : null,
            change: payment.method === "CASH" ? payment.numericChange : null,
          }));
        // ยอดบนใบเสร็จต้องเป็นยอดที่ server บันทึกไว้ (รวมปัดเศษแล้ว) ไม่ใช่ยอดที่จอบวกเอง
        const soldTotal = Number.isFinite(Number(data.total)) ? Number(data.total) : amountDue;
        const nextReceipt: Receipt = {
          orderId: data.orderId ?? null,
          receiptNo: data.receiptNo ?? data.docNo ?? null,
          billNo: data.billNo ?? data.docNo ?? null,
          docNo: data.docNo ?? null,
          taxRequestUrl: data.taxRequestUrl ?? null,
          saleLocationId: data.saleLocationId ?? session.location?.id ?? null,
          posDeviceId: data.posDeviceId ?? session.device.id ?? null,
          shiftId: data.shiftId ?? session.shift.id ?? null,
          lines: cart,
          total: soldTotal,
          tendered: data.cashTendered ?? null,
          change: data.cashChange ?? null,
          at: new Date().toLocaleString("th-TH"),
          atIso: new Date().toISOString(),
          cashier:
            session.cashiers.find((c) => c.id === soldBy)?.name ??
            session.cashiers.find((c) => c.id === soldBy)?.email ??
            "",
          storeName: session.location?.name ?? null,
          branchCode: session.location?.branchCode ?? null,
          posLabel: session.device.registeredPosNo ?? session.device.code,
          vatRegistered: session.vat.registered,
          taxId: session.store?.taxId ?? null,
          vat: parseReceiptVat(data.vat),
          roundingAmount: Number(data.roundingAmount ?? roundingDelta),
          paymentLabel: receiptPayments.length > 1 ? posText("จ่ายหลายวิธี") : receiptPayments[0]?.label ?? posText("ไม่ระบุ"),
          paymentRef: receiptPayments.length === 1 ? receiptPayments[0]?.ref ?? null : null,
          payments: receiptPayments,
          refunds: [],
          memberName: member?.name ?? null,
          memberNo: member?.memberNo ?? null,
          pointsEarned: data.pointsEarned ?? null,
          pointsBalance: data.pointsBalance ?? null,
          discountLines: Array.isArray(data.discountLines) ? data.discountLines : [],
          extraLines: Array.isArray(data.extraLines) ? data.extraLines : [],
          promotionNotes: data.promotionNotes ?? [],
          boardGameTimeNotes: data.boardGameTimeNotes ?? [],
          pickupQueueLabel: typeof data.pickupQueue?.label === "string" ? data.pickupQueue.label : null,
        };
        setReceipt(nextReceipt);
        setJustSold({
          id: data.orderId,
          completedAt: Date.now(),
          tendered: data.cashTendered ?? null,
          memberAttached: Boolean(member),
          memberName: member?.name ?? null,
          pointsEarned: data.pointsEarned ?? null,
          pointsBalance: data.pointsBalance ?? null,
          taxRequestUrl: data.taxRequestUrl ?? null,
          docNo: data.docNo ?? null,
          change: data.cashChange ?? null,
          total: soldTotal,
          // บิลที่ยิงซ้ำ (replayed) ไม่ส่งค่านี้กลับมา — ครัวรับไปตั้งแต่รอบแรกแล้ว
          kitchenTickets: Number(data.kitchenTickets ?? 0) || 0,
          pickupQueueLabel: typeof data.pickupQueue?.label === "string" ? data.pickupQueue.label : null,
          pickupQueueError: typeof data.pickupQueueError === "string" ? data.pickupQueueError : null,
        });
        if (data.pickupQueue || data.pickupQueueError) setPickupQueueRefresh((n) => n + 1);
        window.localStorage.setItem(LAST_RECEIPT_KEY, JSON.stringify(nextReceipt));
        setNotice({
          type: "ok",
          // จ่ายพอดีไม่ต้องประกาศว่าทอน 0 — บอกยอดที่รับไปแทน
          text: posText("ขายสำเร็จ{v0}{v1}{v2}{v3}{v4}", { v0: data.docNo ? posText(" · ใบเสร็จ {v0}", { v0: data.docNo }) : "", v1: data.cashChange != null && Number(data.cashChange) > 0
              ? posText(" · เงินทอน ฿{v0}", { v0: baht(Number(data.cashChange)) })
              : posText(" · รับ ฿{v0}", { v0: baht(soldTotal) }), v2: Number(data.kitchenTickets ?? 0) > 0 ? posText(" · เข้าครัว {v0} รายการ", { v0: Number(data.kitchenTickets) }) : "", v3: data.pickupQueue?.label ? posText(" · คิว {v0}", { v0: data.pickupQueue.label }) : "", v4: data.replayed ? posText(" (บิลเดิม ไม่ได้ขายซ้ำ)") : "" }),
        });
        setCart([]);
        setOpenItems([]);
        clearBoardGameCheckout();
        // สมาชิก/คูปองผูกกับบิล ไม่ใช่กับเครื่อง — ต้องล้างทุกบิล ไม่งั้นลูกค้า
        // คนถัดไปได้ส่วนลด/แต้มของคนก่อน
        clearBillCustomerState();
        releaseAttempt();
        setPayments([{ id: "pay-1", method: "CASH", amount: "", tendered: "", ref: "" }]);
        // บิลถัดไปเริ่มที่ฟอร์มเงินสดง่ายเสมอ ไม่ค้างโหมดจ่ายผสมจากบิลก่อน
        resetToSimpleCash();
        scanRef.current?.clear();
        setSearchTerm("");
        setSearchResults([]);
        setRecentSalesQuery("");
        void loadRecentReceipts("");
      } else {
        let failureText = describeFailure(data);
        // ขายเชื่อแต่คนขายไม่มีสิทธิ์ (9.30) — 403 ที่ไม่มี `status` จะตกไปที่ข้อความ
        // ปลายทางที่บอกไม่ได้ว่าต้องทำอะไรต่อ · ยื่นแผงผู้อนุมัติให้เลย
        if (data?.code === "AR_APPROVAL_REQUIRED") {
          setCreditApproverOpen(true);
          failureText = data.error ?? posText("ให้ผู้มีสิทธิ์ขายเชื่อกด PIN อนุมัติ");
        }
        if (data?.status === "AR_NOT_ALLOWED" && member?.customerId) {
          // วงเงินอาจเพิ่งถูกใช้ไปโดยอีกเครื่อง — ดึงยอดล่าสุดมาให้เห็นทันที
          void loadArAccount(member.customerId);
        }
        if (data?.status === "PAYMENT_MISMATCH") {
          // บิลถูกยกเลิกแล้ว ต้องทิ้งยอดรับเงินเดิมและ preview ส่วนลดเดิมทั้งหมด
          // ไม่เช่นนั้นกดซ้ำก็ส่งยอดเก่าแล้วชน mismatch วนซ้ำ
          setMemberPreview(null);
          setMemberPreviewAppliedKey(null);
          setPayments([{ id: "pay-1", method: "CASH", amount: "", tendered: "", ref: "" }]);
          resetToSimpleCash();
          // recovery ต้องส่ง body เดิมก่อนเพื่อกันบิลซ้ำ จึง refresh ล่วงหน้าไม่ได้
          // เมื่อ server ยืนยันแล้วว่าบิลถูกยกเลิก ค่อยดึงกฎราคาล่าสุดให้ทันที
          // แคชเชียร์ไม่ควรต้องกดชำระอีกครั้งเพียงเพื่อให้ระบบรู้ว่าราคาค้าง
          try {
            const pricingUpdated = await refreshCartPricingBeforePay({ announce: false });
            if (pricingUpdated) {
              failureText += posText(" · อัปเดตราคาในตะกร้าเป็นยอดล่าสุดแล้ว กรุณาตรวจและรับเงินใหม่");
            }
          } catch (refreshError: any) {
            failureText += posText(" · ตรวจราคาล่าสุดอัตโนมัติไม่สำเร็จ ({v0})", { v0: String(refreshError?.message ?? refreshError) });
          }
        }
        notePharmacyBlock(data);
        setNotice({ type: "error", text: failureText });
      }
    } catch {
      // เน็ตหลุดกลางคำขอ: บิลอาจสร้างไปแล้ว → ห้ามให้พนักงานกดขายใหม่ทันที
      setNotice({
        type: "error",
        text: posText("ยังยืนยันผลการขายไม่ได้ — ตรวจบิลล่าสุดก่อน หากไม่พบบิลจึงกดชำระเงินอีกครั้ง ระบบจะใช้คำขอเดิมและไม่สร้างบิลซ้ำ"),
      });
    } finally {
      setBusy(false);
      scanRef.current?.focus();
    }
  }

  async function returnReceipt(row: Receipt) {
    if (!ensureReturnOperatorReady(posText("คืนทั้งบิล"))) return;
    if (!row.orderId) {
      setNotice({ type: "error", text: posText("คืนทั้งบิลไม่ได้: ไม่พบรหัสบิลต้นทาง") });
      return;
    }
    const orderId = row.orderId;
    if (!confirmDiscardBlindReturnDraft(posText("คืนจากใบเสร็จใบนี้"))) return;
    const note = buildReturnNote(orderId);
    if (!note) {
      setNotice({ type: "error", text: posText("กรุณาเลือกประเภทเหตุผลและระบุรายละเอียดก่อนคืนบิล") });
      focusMissingReturnReason(orderId);
      return;
    }
    const refundPaymentOptions = getRefundPaymentOptions(row);
    const selectedRefundMethod = preferredRefundMethods[orderId] ?? "";
    const preferredRefundMethod = refundPaymentOptions.length === 1
      ? refundPaymentOptions[0].method
      : refundPaymentOptions.some((option) => option.method === selectedRefundMethod)
        ? selectedRefundMethod
        : null;
    if (refundPaymentOptions.length > 1 && !preferredRefundMethod) {
      setNotice({ type: "error", text: posText("บิลนี้จ่ายหลายช่องทาง — เลือกช่องทางคืนเงินก่อน") });
      focusLater(refundMethodSelectRef);
      return;
    }
    const isCrossBranch = Boolean(row.saleLocationId && session?.location?.id && row.saleLocationId !== session.location.id);
    if (!window.confirm(posText("{v0}ยืนยันคืนสินค้าที่เหลือทั้งบิล? เงินสดจะถือว่าคืนแล้ว ส่วนบัตร/QR/วอลเล็ทต้องยืนยัน settlement อีกครั้ง", { v0: isCrossBranch ? posText("รายการนี้เป็นการคืนข้ามสาขา สินค้าจะเข้าสต็อกสาขานี้และต้องใช้ผู้อนุมัติคนที่สอง\n\n") : "" }))) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/pos/return", {
        method: "POST",
        headers: { ...authHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          mode: "FULL",
          orderId,
          cashierUserId: cashierId,
          pin,
          note,
          approvalUserId,
          approvalPin,
          preferredRefundMethod,
          idempotencyKey: returnIdempotencyKey(row, "FULL", [], preferredRefundMethod),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.status === "RETURNED") {
        setNotice({
          type: "ok",
          text: data.settlementStatus === "COMPLETED"
            ? posText("รับคืนและคืนเงินจริงครบแล้ว · ยอด ฿{v0}", { v0: baht(Number(data.refundAmount ?? 0)) })
            : posText("รับคืนสินค้าแล้ว · ยอด ฿{v0} · ยังมีช่องทางที่ต้องยืนยันคืนเงินจริง", { v0: baht(Number(data.refundAmount ?? 0)) }),
        });
        {
          const returnReceipt: Receipt = {
            ...row,
            docNo: data.creditNoteNo ?? null,
            referenceDocNo: row.docNo ?? row.orderId ?? null,
            receiptType: "return",
            returnReason: note,
            refundTotal: Number(data.refundAmount ?? row.total),
            lines: buildReturnReceiptLines(
              row,
              Array.isArray(data.returnedItems) ? data.returnedItems : []
            ),
            tendered: null,
            change: null,
            roundingAmount: null,
            at: new Date(data.returnedAt ?? Date.now()).toLocaleString("th-TH"),
            atIso: new Date(data.returnedAt ?? Date.now()).toISOString(),
            cashier: currentCashierName || row.cashier,
            paymentRef: null,
            payments: [],
            refunds: Array.isArray(data.refunds) ? data.refunds : [],
          };
          setReceipt(returnReceipt);
          setReceiptModalOpen(true);
          window.localStorage.setItem(LAST_RECEIPT_KEY, JSON.stringify(returnReceipt));
        }
        setReturnNotes((cur) => ({ ...cur, [orderId]: "" }));
        setReturnReasonCodes((cur) => ({ ...cur, [orderId]: "" }));
        setReturnDrafts((cur) => ({ ...cur, [orderId]: {} }));
        setPreferredRefundMethods((cur) => ({ ...cur, [orderId]: "" }));
        setReturnPanelOrderId(null);
        void refreshReturnState();
        return;
      }
      const message =
        data?.status === "APPROVAL_REQUIRED" ? posText("{v0} — ระบุผู้อนุมัติและ PIN ผู้อนุมัติด้านบน", { v0: data.reason })
        : data?.status === "CROSS_BRANCH_APPROVAL_REQUIRED" ? posText("คืนข้ามสาขาต้องใช้ PIN ของผู้อนุมัติคนที่สองที่มีสิทธิ์รับคืนข้ามสาขา")
        : data?.status === "CHANNEL_RETURN_MANAGED_EXTERNALLY" ? posText("บิล {v0} ต้องคืนผ่าน marketplace ต้นทาง", { v0: data.channel })
        : data?.status === "CROSS_BRANCH_SERIAL_PARTIAL_UNSUPPORTED" ? posText("สินค้ามี serial คืนข้ามสาขาแบบบางส่วนยังไม่ได้ ต้องคืนครบรายการ/ทั้งบิล")
        :
        data?.status === "INVALID_ORDER_STATUS" ? posText("คืนบิลไม่ได้: สถานะปัจจุบันคือ {v0}", { v0: data.current })
        : data?.status === "NO_CONFIRMED_PAYMENTS" ? posText("คืนบิลไม่ได้: ไม่พบ payment ที่ยืนยันแล้ว")
        : data?.status === "SHIFT_NOT_OPEN" ? posText("ต้องเปิดกะของเครื่องนี้ก่อนรับคืนสินค้า")
        : data?.status === "WOULD_OVERDRAW" ? posText("เงินสดในลิ้นชักไม่พอคืนลูกค้า{v0}", { v0: data.available == null ? "" : posText(" · มีตามระบบ ฿{v0}", { v0: baht(Number(data.available)) }) })
        : data?.status === "REFUND_METHOD_UNAVAILABLE" ? posText("คืนผ่าน {v0} ไม่ได้: ยอดช่องทางนี้ถูกคืนครบแล้ว กรุณาโหลดบิลใหม่", { v0: posPaymentMethodLabel(data.method, posText.language) })
        : data?.reason ?? data?.error ?? posText("คืนบิลไม่สำเร็จ ({v0})", { v0: data?.status ?? `HTTP ${res.status}` });
      setNotice({ type: "error", text: message });
    } catch (e: any) {
      setNotice({
        type: "error",
        text: posText("คืนบิลไม่สำเร็จ: {v0} — กดซ้ำได้ ระบบใช้คีย์เดิมและไม่คืนซ้ำ", { v0: String(e?.message ?? e) }),
      });
    } finally {
      setBusy(false);
    }
  }

  async function partialReturnReceipt(row: Receipt) {
    if (!ensureReturnOperatorReady(posText("คืนบางรายการ"))) return;
    if (!row.orderId) {
      setNotice({ type: "error", text: posText("คืนบางรายการไม่ได้: ไม่พบรหัสบิลต้นทาง") });
      return;
    }
    if (!confirmDiscardBlindReturnDraft(posText("คืนรายการจากใบเสร็จใบนี้"))) return;
    const note = buildReturnNote(row.orderId);
    if (!note) {
      setNotice({ type: "error", text: posText("กรุณาเลือกประเภทเหตุผลและระบุรายละเอียดก่อนคืนรายการ") });
      focusMissingReturnReason(row.orderId);
      return;
    }
    const lines = selectedReturnLines(row.lines, returnDrafts[row.orderId] ?? {});
    if (lines.length === 0) {
      setNotice({ type: "error", text: posText("ยังไม่ได้เลือกรายการที่จะคืน") });
      return;
    }
    const refundPaymentOptions = getRefundPaymentOptions(row);
    const selectedRefundMethod = preferredRefundMethods[row.orderId] ?? "";
    const preferredRefundMethod = refundPaymentOptions.length === 1
      ? refundPaymentOptions[0].method
      : refundPaymentOptions.some((option) => option.method === selectedRefundMethod)
        ? selectedRefundMethod
        : null;
    if (refundPaymentOptions.length > 1 && !preferredRefundMethod) {
      setNotice({ type: "error", text: posText("บิลนี้จ่ายหลายช่องทาง — เลือกช่องทางคืนเงินก่อน") });
      focusLater(refundMethodSelectRef);
      return;
    }
    if (!window.confirm(posText("ยืนยันคืนบางรายการ? ระบบจะตรวจราคาส่ง/โปรจากจำนวนที่เหลือใหม่ แล้วคืนเฉพาะส่วนต่างจากยอดที่จ่ายเดิม"))) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/pos/return", {
        method: "POST",
        headers: { ...authHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          mode: "PARTIAL",
          orderId: row.orderId,
          cashierUserId: cashierId,
          pin,
          lines,
          note,
          approvalUserId,
          approvalPin,
          preferredRefundMethod,
          idempotencyKey: returnIdempotencyKey(row, "PARTIAL", lines, preferredRefundMethod),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.status === "PARTIAL_RETURNED") {
        const pricingNote = Number(data.pricingAdjustmentAmount ?? 0) > 0
          ? posText(" · ปรับสิทธิ์ราคาตามจำนวน ฿{v0}", { v0: baht(Number(data.pricingAdjustmentAmount)) })
          : "";
        setNotice({
          type: "ok",
          text: data.settlementStatus === "COMPLETED"
            ? posText("คืนบางรายการและคืนเงินจริงครบแล้ว · ฿{v0}{v1} · คงเหลือสุทธิ ฿{v2}", { v0: baht(Number(data.refundAmount ?? 0)), v1: pricingNote, v2: baht(Number(data.remainingAmount ?? 0)) })
            : posText("รับคืนบางรายการแล้ว · ฿{v0}{v1} · ยังมีช่องทางที่ต้องยืนยันคืนเงินจริง", { v0: baht(Number(data.refundAmount ?? 0)), v1: pricingNote }),
        });
        const returnReceipt: Receipt = {
          ...row,
          docNo: data.creditNoteNo ?? null,
          referenceDocNo: row.docNo ?? row.orderId ?? null,
          receiptType: "return",
          returnReason: note,
          refundTotal: Number(data.refundAmount ?? 0),
          lines: buildReturnReceiptLines(
            row,
            Array.isArray(data.returnedItems) ? data.returnedItems : []
          ),
          tendered: null,
          change: null,
          roundingAmount: null,
          at: new Date(data.returnedAt ?? Date.now()).toLocaleString("th-TH"),
          atIso: new Date(data.returnedAt ?? Date.now()).toISOString(),
          cashier: currentCashierName || row.cashier,
          paymentRef: null,
          payments: [],
          refunds: Array.isArray(data.refunds) ? data.refunds : [],
        };
        setReceipt(returnReceipt);
        setReceiptModalOpen(true);
        window.localStorage.setItem(LAST_RECEIPT_KEY, JSON.stringify(returnReceipt));
        setReturnDrafts((cur) => ({ ...cur, [row.orderId!]: {} }));
        setReturnNotes((cur) => ({ ...cur, [row.orderId!]: "" }));
        setReturnReasonCodes((cur) => ({ ...cur, [row.orderId!]: "" }));
        setPreferredRefundMethods((cur) => ({ ...cur, [row.orderId!]: "" }));
        setReturnPanelOrderId(null);
        void refreshReturnState();
        return;
      }
      const message =
        data?.status === "APPROVAL_REQUIRED" ? posText("{v0} — ระบุผู้อนุมัติและ PIN ผู้อนุมัติด้านบน", { v0: data.reason })
        : data?.status === "CROSS_BRANCH_APPROVAL_REQUIRED" ? posText("คืนข้ามสาขาต้องใช้ PIN ของผู้อนุมัติคนที่สองที่มีสิทธิ์รับคืนข้ามสาขา")
        : data?.status === "CHANNEL_RETURN_MANAGED_EXTERNALLY" ? posText("บิล {v0} ต้องคืนผ่าน marketplace ต้นทาง", { v0: data.channel })
        : data?.status === "CROSS_BRANCH_SERIAL_PARTIAL_UNSUPPORTED" ? posText("สินค้ามี serial คืนข้ามสาขาแบบบางส่วนยังไม่ได้ ต้องคืนครบรายการ/ทั้งบิล")
        :
        data?.status === "GIFT_RETURN_REQUIRED" ? data.reason
        : data?.status === "RETURN_QTY_EXCEEDED" ? posText("จำนวนที่คืนเกินกว่าที่ยังคืนได้")
        : data?.status === "REPRICE_PAYMENT_REQUIRED"
          ? posText("คืนรายการนี้ไม่ได้ในขั้นตอนคืนเงิน: เมื่อประเมินราคาตามจำนวนใหม่ ยอดสินค้าที่เหลือสูงกว่ายอดหลังคืน ฿{v0}", { v0: baht(Number(data.additionalAmount ?? 0)) })
        : data?.status === "ITEM_NOT_FOUND" ? posText("ไม่พบรายการสินค้าที่ต้องการคืน")
        : data?.status === "INVALID_ORDER_STATUS" ? posText("คืนบางรายการไม่ได้: สถานะปัจจุบันคือ {v0}", { v0: data.current })
        : data?.status === "SHIFT_NOT_OPEN" ? posText("ต้องเปิดกะของเครื่องนี้ก่อนรับคืนสินค้า")
        : data?.status === "WOULD_OVERDRAW" ? posText("เงินสดในลิ้นชักไม่พอคืนลูกค้า{v0}", { v0: data.available == null ? "" : posText(" · มีตามระบบ ฿{v0}", { v0: baht(Number(data.available)) }) })
        : data?.status === "REFUND_METHOD_UNAVAILABLE" ? posText("คืนผ่าน {v0} ไม่ได้: ยอดช่องทางนี้ถูกคืนครบแล้ว กรุณาโหลดบิลใหม่", { v0: posPaymentMethodLabel(data.method, posText.language) })
        : data?.reason ?? data?.error ?? posText("คืนบางรายการไม่สำเร็จ ({v0})", { v0: data?.status ?? `HTTP ${res.status}` });
      setNotice({ type: "error", text: message });
    } catch (e: any) {
      setNotice({
        type: "error",
        text: posText("คืนบางรายการไม่สำเร็จ: {v0} — กดซ้ำได้ ระบบใช้คีย์เดิมและไม่คืนซ้ำ", { v0: String(e?.message ?? e) }),
      });
    } finally {
      setBusy(false);
    }
  }

  async function completeRefundSettlement(row: Receipt, allocation: NonNullable<Receipt["refunds"]>[number]) {
    if (busy) return;
    const approverId = approvalUserId || cashierId;
    const approverPin = approvalUserId ? approvalPin : pin;
    if (!approverId || !approverPin) {
      setNotice({ type: "error", text: posText("กรุณาระบุผู้มีสิทธิ์คืนเงินและ PIN") });
      if (!approverId) focusLater(approvalUserSelectRef);
      else if (approvalUserId) focusLater(approvalPinRef);
      else focusLater(pinRef);
      return;
    }
    const externalRef = (settlementRefs[allocation.id] ?? "").trim();
    if (allocation.method !== "CASH" && !externalRef) {
      setNotice({ type: "error", text: posText("กรุณากรอกเลขอ้างอิงจากธนาคาร/เครื่องบัตร/วอลเล็ทก่อนยืนยัน") });
      return;
    }
    if (!window.confirm(posText("ยืนยันว่าคืนเงินจริง ฿{v0} ผ่าน {v1} สำเร็จแล้ว?", { v0: baht(allocation.amount), v1: allocation.method }))) return;
    setBusy(true);
    try {
      const res = await fetch("/api/pos/refund-settlement", {
        method: "POST",
        headers: { ...authHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          allocationId: allocation.id,
          userId: approverId,
          pin: approverPin,
          externalRef,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const message = data?.status === "APPROVAL_REQUIRED"
          ? posText("ผู้ยืนยันไม่มีสิทธิ์ payment.refund")
          : data?.status === "SHIFT_NOT_OPEN"
            ? posText("ต้องเปิดกะของเครื่องนี้ก่อนยืนยันคืนเงินจริง")
          : data?.status === "REFERENCE_REQUIRED"
            ? posText("ต้องมีเลขอ้างอิงการคืนเงินจริง")
            : data?.error ?? posText("ยืนยันคืนเงินไม่สำเร็จ (HTTP {v0})", { v0: res.status });
        setNotice({ type: "error", text: message });
        return;
      }
      setNotice({ type: "ok", text: posText("ยืนยันคืนเงินจริง ฿{v0} สำเร็จแล้ว", { v0: baht(allocation.amount) }) });
      setSettlementRefs((cur) => ({ ...cur, [allocation.id]: "" }));
      await refreshReturnState();
      if (receipt?.orderId === row.orderId) await loadLastReceiptFromServer();
    } catch (e: any) {
      setNotice({ type: "error", text: posText("ยืนยันคืนเงินไม่สำเร็จ: {v0}", { v0: String(e?.message ?? e) }) });
    } finally {
      setBusy(false);
    }
  }

  async function startExchangeFromReceipt(row: Receipt) {
    if (!ensureReturnOperatorReady(posText("ทำบิลเปลี่ยนสินค้า"))) return;
    if (!row.orderId) {
      setNotice({ type: "error", text: posText("ทำบิลเปลี่ยนสินค้าไม่ได้: ไม่พบรหัสบิลต้นทาง") });
      return;
    }
    if (hasPendingOrderWrite) {
      setNotice({ type: "error", text: posText("มีบิลที่ผลลัพธ์ยังไม่แน่ชัด — กู้บิลนั้นให้เสร็จก่อนทำรายการเปลี่ยนสินค้า") });
      return;
    }
    const replacingSaleCart = !blindOpen && (cart.length > 0 || openItems.length > 0 || extraLines.length > 0);
    if (!confirmDiscardBlindReturnDraft(posText("ทำบิลเปลี่ยนสินค้าจากใบเสร็จใบนี้"))) return;

    const note = buildReturnNote(row.orderId);
    if (!note) {
      setNotice({ type: "error", text: posText("กรุณาเลือกประเภทเหตุผลและระบุรายละเอียดก่อนเปลี่ยนสินค้า") });
      focusMissingReturnReason(row.orderId);
      return;
    }
    const lines = selectedReturnLines(row.lines, returnDrafts[row.orderId] ?? {});
    if (lines.length === 0) {
      setNotice({ type: "error", text: posText("เลือกจำนวนสินค้าที่ต้องการเปลี่ยนอย่างน้อย 1 รายการ") });
      return;
    }
    if (lines.some((line) => line.orderItemId.startsWith("-"))) {
      setNotice({ type: "error", text: posText("สินค้าชั่วคราวทำบิลเปลี่ยนต่ออัตโนมัติไม่ได้ — คืนรายการก่อน แล้วเปิดบิลขายใหม่") });
      return;
    }
    const refundPaymentOptions = getRefundPaymentOptions(row);
    const selectedRefundMethod = preferredRefundMethods[row.orderId] ?? "";
    const preferredRefundMethod = refundPaymentOptions.length === 1
      ? refundPaymentOptions[0].method
      : refundPaymentOptions.some((option) => option.method === selectedRefundMethod)
        ? selectedRefundMethod
        : null;
    if (refundPaymentOptions.length > 1 && !preferredRefundMethod) {
      setNotice({ type: "error", text: posText("บิลนี้จ่ายหลายช่องทาง — เลือกช่องทางคืนเงินก่อน") });
      focusLater(refundMethodSelectRef);
      return;
    }
    if (replacingSaleCart && !window.confirm(
      posText("ตะกร้าขายปัจจุบันมี {v0} รายการและจะถูกแทนที่ด้วยบิลเปลี่ยนสินค้า ต้องการทำต่อหรือไม่?", { v0: cart.length + openItems.length + extraLines.length })
    )) return;
    if (!window.confirm(
      posText("ยืนยันรับคืนสินค้าที่เลือกก่อนเปิดบิลเปลี่ยน? เงินสดจะถือว่าคืนแล้ว ส่วนบัตร/QR/วอลเล็ทต้องยืนยันคืนเงินจริงอีกครั้ง")
    )) return;

    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/pos/return", {
        method: "POST",
        headers: { ...authHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          mode: "PARTIAL",
          orderId: row.orderId,
          cashierUserId: cashierId,
          pin,
          lines,
          note,
          approvalUserId,
          approvalPin,
          preferredRefundMethod,
          idempotencyKey: returnIdempotencyKey(row, "PARTIAL", lines, preferredRefundMethod),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.status !== "PARTIAL_RETURNED") {
        const message =
          data?.status === "APPROVAL_REQUIRED" ? posText("{v0} — ระบุผู้อนุมัติและ PIN ผู้อนุมัติด้านบน", { v0: data.reason })
          : data?.status === "CROSS_BRANCH_APPROVAL_REQUIRED" ? posText("คืนข้ามสาขาต้องใช้ PIN ของผู้อนุมัติคนที่สองที่มีสิทธิ์รับคืนข้ามสาขา")
          : data?.status === "CHANNEL_RETURN_MANAGED_EXTERNALLY" ? posText("บิล {v0} ต้องคืนผ่าน marketplace ต้นทาง", { v0: data.channel })
          : data?.status === "CROSS_BRANCH_SERIAL_PARTIAL_UNSUPPORTED" ? posText("สินค้ามี serial คืนข้ามสาขาแบบบางส่วนยังไม่ได้ ต้องคืนครบรายการ/ทั้งบิล")
          : data?.status === "RETURN_QTY_EXCEEDED" ? posText("จำนวนที่เปลี่ยนเกินกว่าที่ยังคืนได้")
          : data?.status === "GIFT_RETURN_REQUIRED" ? data.reason
          : data?.status === "REPRICE_PAYMENT_REQUIRED"
            ? posText("เปลี่ยนรายการนี้ไม่ได้: เมื่อประเมินราคาตามจำนวนใหม่ ต้องรับเงินเพิ่มก่อน ฿{v0}", { v0: baht(Number(data.additionalAmount ?? 0)) })
          : data?.status === "ITEM_NOT_FOUND" ? posText("ไม่พบรายการสินค้าที่ต้องการเปลี่ยน")
          : data?.status === "INVALID_ORDER_STATUS" ? posText("เปลี่ยนสินค้าไม่ได้: สถานะบิลปัจจุบันคือ {v0}", { v0: data.current })
          : data?.status === "SHIFT_NOT_OPEN" ? posText("ต้องเปิดกะของเครื่องนี้ก่อนรับคืนเพื่อเริ่มบิลเปลี่ยนสินค้า")
          : data?.status === "WOULD_OVERDRAW" ? posText("เงินสดในลิ้นชักไม่พอคืนก่อนเริ่มบิลเปลี่ยน{v0}", { v0: data.available == null ? "" : posText(" · มีตามระบบ ฿{v0}", { v0: baht(Number(data.available)) }) })
          : data?.status === "REFUND_METHOD_UNAVAILABLE" ? posText("คืนผ่าน {v0} ไม่ได้: ยอดช่องทางนี้ถูกคืนครบแล้ว กรุณาโหลดบิลใหม่", { v0: posPaymentMethodLabel(data.method, posText.language) })
          : data?.reason ?? data?.error ?? posText("เริ่มบิลเปลี่ยนสินค้าไม่สำเร็จ ({v0})", { v0: data?.status ?? `HTTP ${res.status}` });
        setNotice({ type: "error", text: message });
        return;
      }

      const returnedItems = Array.isArray(data.returnedItems)
        ? data.returnedItems as Array<{ orderItemId: string; packQty: number; refundAmount: number }>
        : [];
      const returnedById = new Map(returnedItems.map((item) => [String(item.orderItemId), Number(item.packQty)]));
      const exchangeSeed = row.lines.flatMap((line, idx): CartLine[] => {
        const packQty = line.orderItemId ? Number(returnedById.get(line.orderItemId) ?? 0) : 0;
        if (packQty <= 0) return [];
        return [{
          sku: line.sku,
          productName: line.productName,
          receiptName: line.receiptName,
          size: line.size,
          packCode: line.packCode,
          unitName: line.unitName,
          baseQty: line.baseQty,
          packPrice: line.packPrice,
          basePrice: line.basePrice,
          available: 0,
          packQty,
          key: `exchange-${row.orderId}-${idx}-${line.orderItemId}`,
        }];
      });

      // หลังรับคืนสำเร็จ สต็อก/ราคาอาจเปลี่ยนแล้ว จึงดึง snapshot ล่าสุดก่อนวางในบิลใหม่
      // ถ้าอ่านบางรายการไม่ได้ยังคง seed จากใบเดิมไว้ และ pay() จะ canonicalize/ตรวจซ้ำอีกครั้ง
      const refreshedCart = await Promise.all(exchangeSeed.map(async (line): Promise<CartLine> => {
        try {
          const params = new URLSearchParams({ code: line.sku, size: line.size, packCode: line.packCode });
          const scanRes = await fetch(`/api/pos/scan?${params.toString()}`, { headers: authHeaders, cache: "no-store" });
          if (!scanRes.ok) return line;
          const latest = await scanRes.json() as ScanHit;
          return { ...line, ...latest, packQty: line.packQty, key: line.key, serials: undefined };
        } catch {
          return line;
        }
      }));

      const returnReceipt: Receipt = {
        ...row,
        docNo: data.creditNoteNo ?? null,
        referenceDocNo: row.docNo ?? row.orderId ?? null,
        receiptType: "return",
        returnReason: note,
        refundTotal: Number(data.refundAmount ?? 0),
        lines: buildReturnReceiptLines(row, returnedItems),
        tendered: null,
        change: null,
        roundingAmount: null,
        at: new Date(data.returnedAt ?? Date.now()).toLocaleString("th-TH"),
        atIso: new Date(data.returnedAt ?? Date.now()).toISOString(),
        cashier: currentCashierName || row.cashier,
        paymentRef: null,
        payments: [],
        refunds: Array.isArray(data.refunds) ? data.refunds : [],
      };
      window.localStorage.setItem(LAST_RECEIPT_KEY, JSON.stringify(returnReceipt));
      setReceipt(returnReceipt);
      setReceiptModalOpen(false);

      // บิลใหม่ต้องไม่รับช่วงคูปอง แต้ม ส่วนลดมือ การอนุมัติยา ค่าบริการ หรือบัญชีเครดิต
      // จากตะกร้าก่อนหน้า จากนั้นค่อยยกสมาชิกเดิมกลับมาเพื่อคิดสิทธิ์ใหม่จากข้อมูลสด
      clearBillCustomerState();
      setCart(refreshedCart);
      setPayments([{ id: "pay-1", method: "CASH", amount: "", tendered: "", ref: "" }]);
      resetToSimpleCash();
      if (row.memberNo) {
        void (async () => {
          try {
            const memberRes = await fetch(`/api/pos/member?q=${encodeURIComponent(row.memberNo!)}`, {
              headers: authHeaders, cache: "no-store",
            });
            const memberData = await memberRes.json();
            const hit = (Array.isArray(memberData.members) ? memberData.members : [])
              .find((candidate: PosMember) => candidate.memberNo === row.memberNo);
            if (hit) setMember(hit);
          } catch { /* สมาชิกหาใหม่ไม่สำเร็จไม่ควรย้อนการคืนที่ commit แล้ว — พนักงานค้นเองได้ */ }
        })();
      }
      setReturnDrafts((cur) => ({ ...cur, [row.orderId!]: {} }));
      setReturnNotes((cur) => ({ ...cur, [row.orderId!]: "" }));
      setReturnReasonCodes((cur) => ({ ...cur, [row.orderId!]: "" }));
      setPreferredRefundMethods((cur) => ({ ...cur, [row.orderId!]: "" }));
      setReturnPanelOrderId(null);
      setTab("sell");
      void refreshReturnState();
      const settlementNote = data.settlementStatus === "COMPLETED"
        ? posText("คืนเงินจริงของเดิมครบแล้ว")
        : posText("รับคืนของเดิมแล้ว แต่ยังมีช่องทางที่ต้องยืนยันคืนเงินจริง");
      setNotice({
        type: "ok",
        text: posText("{v0} · เปิดบิลใหม่จาก {v1} รายการแล้ว — ปรับสินค้าและรับเงินใหม่ต่อได้เลย", { v0: settlementNote, v1: refreshedCart.length }),
      });
    } catch (e: any) {
      setNotice({
        type: "error",
        text: posText("เริ่มบิลเปลี่ยนสินค้าไม่สำเร็จ: {v0} — กดซ้ำได้ ระบบใช้คีย์เดิมและไม่คืนซ้ำ", { v0: String(e?.message ?? e) }),
      });
    } finally {
      setBusy(false);
    }
  }

  const activeReceiptRefundSummary = receipt ? getReceiptRefundSummary(receipt) : null;

  if (!token || tokenRejected) {
    return (
      <div style={{ maxWidth: 460, margin: "0 auto", padding: 32 }}>
        <h1 style={{ fontSize: 20, fontWeight: 500 }}>{posText("ตั้งค่าเครื่องขาย")}</h1>
        <PosLanguageSetting />
        {notice && (
          <PosDismissibleAlert key={`${notice.type}:${notice.text}`} role="alert" onClose={() => setNotice(null)}
            style={{ background: "var(--posx-danger-bg, #fdecea)", color: "var(--posx-danger-text, #611a15)", padding: 12, borderRadius: 8, margin: "12px 0" }}>
            {notice.text}
          </PosDismissibleAlert>
        )}
        <div style={{ background: "var(--posx-info-bg, #e6f4ff)", color: "var(--posx-info-text, #003a8c)", padding: 12, borderRadius: 8, margin: "12px 0", fontSize: 14 }}>
          <b>{posText("ผู้จัดการทำครั้งเดียวตอนตั้งเครื่อง")}</b> {" " + posText("— เหมือนต่อ Wi-Fi ให้แท็บเล็ต") + " "}<br />
          {posText("พนักงานขาย") + " "}<b>{posText("ไม่ต้องใช้ลิงก์หรือ token นี้เลย")}</b> {" " + posText("เปิดเครื่องมาก็เลือกชื่อตัวเองแล้วใส่ PIN ได้ทันที") + " "}</div>
        {tokenRejected && (
          <PosDismissibleAlert style={{ background: "var(--posx-danger-bg, #fdecea)", color: "var(--posx-danger-text, #611a15)", padding: 12, borderRadius: 8, margin: "12px 0" }}>
            <div style={{ fontWeight: 500 }}>{posText("ระบบไม่รับ token ของเครื่องนี้")}</div>
            <div style={{ marginTop: 4 }}>
              {posText("สาเหตุที่พบบ่อยที่สุดคือมีการกด \"ออก token\" ใหม่ให้เครื่องนี้ระหว่างที่จอขายเปิดอยู่ — ตัวเก่าจะใช้ไม่ได้ทันที") + " "}</div>
            <div style={{ marginTop: 8, fontSize: 12 }}>POS_AUTHENTICATION</div>
            <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
              {token && (
                <button
                  onClick={() => { setTokenRejected(false); void loadSession(); }}
                  style={{ padding: "8px 16px" }}
                >
                  {posText("ลองใหม่ด้วย token เดิม") + " "}</button>
              )}
              <a href="/admin/pos-devices" style={{ padding: "8px 16px" }}>{posText("ไปออก token ใหม่")}</a>
            </div>
          </PosDismissibleAlert>
        )}
        {desktopClient ? (
          <>
            <p style={{ color: "var(--posx-muted, #666)", fontSize: 14 }}>
              {posText("กลับไปหน้าตั้งค่า BMS POS+ Desktop เพื่อเปลี่ยน Server URL หรือจับคู่ด้วย token ใหม่") + " "}</p>
            <button
              onClick={() => { void unpair(); }}
              style={{ width: "100%", padding: 14, fontSize: 16, marginTop: 12 }}
            >
              {posText("ตั้งค่าแอปใหม่") + " "}</button>
          </>
        ) : (
          <>
            <p style={{ color: "var(--posx-muted, #666)", fontSize: 14 }}>
              {tokenRejected
                ? posText("ถ้าออก token ใหม่มาแล้ว วางลิงก์หรือ token ตัวใหม่ที่นี่")
                : posText("ใส่รหัสจับคู่ใช้ครั้งเดียว (pcd_...) จากหน้าแอดมิน หรือ token เดิมของเครื่องนี้")}
            </p>
            <input
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              placeholder={posText("pcd_... หรือ pos_...")}
              autoComplete="off"
              style={{ width: "100%", padding: 12, fontSize: 16, marginTop: 12 }}
            />
            <button
              disabled={!tokenInput.trim() || pairingCodeBusy}
              onClick={async () => {
                const raw = tokenInput.trim();
                // A one-time code is redeemed on this page's own server; the token it returns
                // never appears in the address bar, history or a reusable QR.
                const pairing = browserPairingCodeFrom(raw, window.location.origin);
                if (pairing?.kind === "other-server") {
                  setNotice({ type: "error", text: posText("รหัสนี้เป็นของเซิร์ฟเวอร์ {v0} เปิดหน้าขายจากเซิร์ฟเวอร์นั้นแล้วจับคู่ใหม่", { v0: pairing.serverUrl }) });
                  return;
                }
                if (pairing?.kind === "code") {
                  setPairingCodeBusy(true);
                  try {
                    const redeemed = await redeemBrowserPairingCode(pairing.code);
                    if (!redeemed.ok) {
                      setNotice({ type: "error", text: redeemed.reason === "INVALID"
                        ? posText("รหัสจับคู่ใช้ไม่ได้ (ใช้ไปแล้ว หมดอายุ หรือพิมพ์ไม่ครบ) กรุณาสร้าง QR จับคู่ใหม่จากหน้าจัดการเครื่อง POS")
                        : redeemed.reason === "RATE_LIMITED"
                          ? posText("ส่งคำขอถี่เกินไป รอสักครู่แล้วลองใหม่")
                          : posText("ติดต่อเซิร์ฟเวอร์เพื่อจับคู่ไม่สำเร็จ ตรวจการเชื่อมต่อแล้วลองใหม่") });
                      return;
                    }
                    if (!writeBrowserPosDeviceToken(redeemed.token)) return;
                    const namespace = await posDeviceStorageNamespace(redeemed.token);
                    setTokenInput("");
                    setToken(redeemed.token);
                    setDeviceStorageNamespace(namespace);
                    setTokenRejected(false);
                    setSessionError("");
                    setNotice(null);
                  } finally {
                    setPairingCodeBusy(false);
                  }
                  return;
                }
                // ก๊อปมาทั้งลิงก์ก็รับ — ดึงเฉพาะค่า token ออกมาให้เอง
                let t = raw;
                const m = raw.match(/[?&](?:t|token)=([^&\s]+)/);
                if (m) t = decodeURIComponent(m[1]);
                else if (raw.includes("/")) t = raw.split("/").pop() ?? raw;
                if (!writeBrowserPosDeviceToken(t)) return;
                setToken(t);
                setDeviceStorageNamespace(t);
                setTokenRejected(false);
                setSessionError("");
              }}
              style={{ width: "100%", padding: 14, fontSize: 16, marginTop: 12 }}
            >
              {posText("จับคู่") + " "}</button>
          </>
        )}
        <p style={{ color: "var(--posx-muted, #888)", fontSize: 12, marginTop: 16 }}>
          {posText("เครื่องนี้จะจำ token ไว้จนกว่าจะกดเลิกจับคู่ — ไม่ต้องใส่ใหม่ทุกวัน") + " "}</p>
      </div>
    );
  }

  // height/overflow อยู่ใน CSS ด้านล่าง ไม่ใช่ inline — inline ชนะ media query เสมอ
  // และต้องประกาศ 100vh ก่อน 100dvh เพื่อให้เบราว์เซอร์เก่าที่ไม่รู้จัก dvh ตกมาใช้ vh
  return (
    <div
      className={`pos-page${embedded ? " pos-page--embedded" : ""}${session?.businessArchetype === "restaurant" ? " pos-page--restaurant-context" : ""}`}
      style={{ display: "flex" }}
      onInputCapture={clearInvalidField}
      onChangeCapture={clearInvalidField}
    >
      <style>{`
        .pos-page, .pos-page * { box-sizing: border-box; }
        /* 100vh บนมือถือ = ความสูงตอนแถบ URL ยุบ ไม่หดตามตอนแถบโผล่ → ท้ายหน้า
           (แถบงานด้านล่าง) ถูกดันต่ำกว่าพื้นที่ที่มองเห็นจนตัวหนังสือโดนตัด
           dvh หดตามจริง จึงเป็นค่าที่ถูกสำหรับ app-shell ที่มีแถบติดขอบล่าง */
        .pos-page { height: 100vh; height: 100dvh; overflow: hidden; }
        .pos-page--restaurant-context:not(.pos-page--embedded) {
          /* ค่า fallback ใช้เฉพาะเมื่อเปิด /pos ตรง ๆ · ตอนฝังใน /pos/restaurant ต้องไม่ประกาศซ้ำ
             เพราะกฎบน element นี้ชนะค่าที่สืบทอดจาก shell เสมอ — เคยทำให้โหมดมืดได้ปุ่มสีเขียวอ่อน */
          --pos-accent: #1f604c; --pos-accent-hover: #2d745f;
          --pos-accent-active: #174a3b; --pos-accent-bg: #e8f3ee;
        }
        .pos-page--embedded { height: 100%; min-height: 0; background: transparent; }
        .pos-page--embedded .pos-rail,
        .pos-page--embedded .pos-topbar { display: none; }
        .pos-page--embedded .pos-body { padding: 0; gap: 8px; }
        /* หน้าไม่เลื่อนทั้งหน้า — ให้แต่ละคอลัมน์เลื่อนของตัวเอง ปุ่มชำระเงิน
           จึงอยู่ที่เดิมเสมอแม้ตะกร้าจะยาว */
        .pos-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 12px; padding: 12px; overflow: hidden; }
        .pos-rail { width: 64px; flex: none; display: flex; flex-direction: column; gap: 5px; padding: 12px 7px;
                    background: var(--posx-surface, #fff); border-right: 1px solid var(--pos-line, var(--posx-line, #e5e7eb)); box-shadow: 1px 0 0 rgba(15,23,42,.02); }
        .pos-rail button { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px;
                           height: 58px; width: 100%; border-radius: 8px; font-size: 11px; white-space: nowrap;
                           border: 1px solid transparent; background: transparent; color: var(--posx-ink2, #475467); cursor: pointer; box-shadow: none; }
        .pos-rail button[aria-current="true"] { background: var(--pos-accent-bg); color: var(--pos-accent); border-color: var(--pos-accent-hover); font-weight: 600; box-shadow: inset 3px 0 0 var(--pos-accent); }
        /* ไอคอนเป็น SVG แล้ว — font-size คุมขนาดไม่ได้ ต้องกำหนดที่ตัว svg เอง
           display:block กัน baseline gap ที่ทำให้ไอคอนกับ label ห่างไม่เท่ากันทุกแท็บ */
        .pos-rail .pos-rail-icon { line-height: 1; display: flex; }
        .pos-rail .pos-rail-icon svg { width: 19px; height: 19px; display: block; }
        .pos-pane { flex: 1; min-height: 0; overflow-y: auto; }
        .pos-ret-pending-row {
          display: grid;
          grid-template-columns: minmax(0,1.4fr) minmax(160px,0.8fr) minmax(220px,1fr) auto;
          gap: 8px;
          align-items: center;
        }
        .pos-ret-pending-actions {
          display: flex;
          gap: 8px;
          justify-content: flex-end;
          flex-wrap: wrap;
        }
        .pos-ret-card--highlight {
          border-color: var(--posx-warn-line, #faad14) !important;
          box-shadow: 0 0 0 3px rgba(250, 173, 20, 0.18);
        }
        .pos-help { position: relative; display: inline-flex; margin-inline-start: 5px; vertical-align: middle; }
        .pos-help > summary { list-style: none; width: 22px; height: 22px; display: inline-flex;
          align-items: center; justify-content: center; border: 0; border-radius: 50%; cursor: pointer;
          color: var(--pos-accent); background: var(--pos-accent-bg); font-size: 15px; }
        .pos-help > summary::-webkit-details-marker { display: none; }
        .pos-help > summary:focus-visible { outline: 2px solid var(--pos-accent); outline-offset: 2px; }
        .pos-help[open] > summary { color: #fff; background: var(--pos-accent); }
        .pos-help-popover { position: absolute; z-index: 80; top: calc(100% + 7px); left: 0;
          width: min(310px, calc(100vw - 32px)); padding: 11px 12px; border: 1px solid var(--posx-info-line, #b5d4f4);
          border-radius: 8px; background: var(--posx-surface, #fff); color: var(--posx-ink, #263238); box-shadow: 0 8px 24px rgba(0,0,0,.16);
          font-size: 12px; line-height: 1.55; font-weight: 400; text-align: left; }
        .pos-help--right .pos-help-popover { left: auto; right: 0; }
        .pos-help-popover strong, .pos-help-popover span { display: block; }
        .pos-help-popover strong { margin-bottom: 3px; font-size: 13px; color: var(--posx-info-text, #163b66); }
        .pos-rail-count {
          font-size: 10px;
          line-height: 1;
          border-radius: 999px;
          padding: 3px 6px;
          font-weight: 700;
          min-width: 20px;
          text-align: center;
        }
        .pos-rail-count--pending {
          background: var(--posx-warn-bg, #fff1b8);
          color: var(--posx-warn-text, #8a6100);
          border: 1px solid var(--posx-warn-line, #ffd666);
        }
        .pos-rail-count--normal {
          background: var(--posx-soft, #f0f0f0);
          color: var(--posx-ink2, #595959);
          border: 1px solid var(--posx-line, #d9d9d9);
        }
        .pos-device-settings {
          width: 100%; max-width: 1280px; margin: 0 auto; padding: 2px 0 24px;
          display: flex; flex-direction: column; gap: 28px;
        }
        .pos-settings-section { display: flex; flex-direction: column; gap: 12px; }
        .pos-settings-section-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; }
        .pos-settings-section-head h2 { margin: 0; color: var(--posx-ink, #1d2939); font-size: 20px; line-height: 1.25; }
        .pos-settings-section-head p { margin: 4px 0 0; color: var(--posx-muted, #667085); font-size: 13px; }
        .pos-settings-card,
        .pos-display-overview,
        .pos-display-role-card {
          border: 1px solid var(--posx-line, #d9e2ef); border-radius: 12px;
          background: var(--posx-surface, #fff); box-shadow: 0 1px 2px rgba(16, 24, 40, .035);
        }
        .pos-settings-card { padding: 16px; }
        .pos-display-overview {
          min-height: 70px; padding: 12px 16px; display: grid; align-items: center;
          grid-template-columns: minmax(150px, 1.2fr) repeat(3, minmax(130px, 1fr)) auto; gap: 0;
        }
        .pos-display-overview-title,
        .pos-display-metric { min-width: 0; display: flex; align-items: center; gap: 9px; padding: 4px 18px; }
        .pos-display-overview-title { padding-left: 0; color: var(--posx-ink, #1d2939); font-size: 15px; }
        .pos-display-overview-title svg { color: var(--pos-accent, #1677ff); font-size: 20px; }
        .pos-display-metric { justify-content: space-between; border-left: 1px solid var(--posx-line, #e4e7ec); }
        .pos-display-metric span { color: var(--posx-ink2, #475467); font-size: 13px; }
        .pos-display-metric strong { color: var(--posx-ink, #1d2939); white-space: nowrap; font-size: 14px; }
        .pos-display-identify { min-height: 42px; margin-left: 12px; }
        .pos-settings-inline-warning {
          padding: 9px 12px; border: 1px solid var(--posx-warn-line, #ffe58f); border-radius: 9px;
          color: var(--posx-warn-text, #ad6800); background: var(--posx-warn-bg, #fffbe6); font-size: 12px;
        }
        .pos-display-role-list { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: stretch; gap: 16px; }
        .pos-display-role-card { min-width: 0; padding: 22px; display: flex; flex-direction: column; }
        .pos-display-role-head { min-height: 64px; display: flex; align-items: flex-start; justify-content: space-between; gap: 18px; }
        .pos-display-role-head h3 { margin: 0; color: var(--posx-ink, #1d2939); font-size: 16px; }
        .pos-display-role-head p { margin: 4px 0 0; color: var(--posx-muted, #667085); font-size: 12px; }
        .pos-settings-status {
          display: inline-flex; align-items: center; justify-content: center; min-height: 28px; padding: 4px 10px;
          border-radius: 999px; font-size: 12px; font-weight: 650; white-space: nowrap;
          color: var(--posx-muted, #667085); background: var(--posx-soft, #f2f4f7);
        }
        .pos-settings-status[data-tone="ready"] { color: var(--posx-ok-text, #237804); background: var(--posx-ok-bg, #f6ffed); }
        .pos-settings-status[data-tone="warning"] { color: var(--posx-warn-text, #ad6800); background: var(--posx-warn-bg, #fffbe6); }
        .pos-display-role-controls {
          display: grid; grid-template-columns: minmax(0, 1fr);
          align-items: end; row-gap: 16px; margin-top: 24px;
        }
        .pos-display-toggle-field,
        .pos-display-select-field { min-width: 0; display: flex; flex-direction: column; gap: 7px; }
        .pos-settings-field-label { color: var(--posx-ink2, #475467); font-size: 12px; font-weight: 650; }
        .pos-display-toggle-control { min-height: 44px; display: flex; align-items: center; gap: 9px; }
        .pos-display-toggle-copy { color: var(--posx-ink2, #475467); font-size: 13px; }
        .pos-display-select { width: 100%; }
        .pos-display-select .ant-select-selector { min-height: 44px !important; align-items: center; }
        .pos-display-multi-queue {
          display: grid; grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 14px; margin-top: 18px; padding-top: 18px;
          border-top: 1px solid var(--posx-line, #e4e7ec);
        }
        .pos-display-multi-queue-list, .pos-display-multi-queue > .pos-settings-inline-warning { grid-column: 1 / -1; }
        .pos-display-multi-queue-list { display: flex; flex-direction: column; gap: 8px; }
        .pos-display-multi-queue-row {
          min-width: 0; display: flex; align-items: center; justify-content: space-between;
          gap: 12px; padding: 10px 12px; border: 1px solid var(--posx-line, #e4e7ec);
          border-radius: 9px; background: var(--posx-soft, #f8fafc);
        }
        .pos-display-multi-queue-row > span { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
        .pos-display-multi-queue-row strong { overflow-wrap: anywhere; font-size: 13px; }
        .pos-display-multi-queue-row small { color: var(--posx-muted, #667085); font-size: 12px; }
        .pos-display-preview-button { width: 100%; min-height: 44px; margin-top: 4px; }
        .pos-display-role-foot {
          min-height: 46px; margin-top: 14px; display: flex; align-items: flex-start; justify-content: space-between; gap: 12px;
          color: var(--posx-muted, #667085); font-size: 12px;
        }
        .pos-display-advanced { margin-top: auto; border: 1px solid var(--posx-line, #e4e7ec); border-radius: 9px; overflow: hidden; }
        .pos-display-advanced > summary {
          min-height: 52px; padding: 10px 14px; list-style: none; cursor: pointer;
          display: flex; align-items: center; gap: 18px; background: var(--posx-soft, #f8fafc);
        }
        .pos-display-advanced > summary::-webkit-details-marker { display: none; }
        .pos-display-advanced > summary::after { content: "⌄"; margin-left: auto; color: var(--posx-muted, #667085); font-size: 18px; }
        .pos-display-advanced[open] > summary::after { transform: rotate(180deg); }
        .pos-display-advanced > summary span { color: var(--posx-ink, #1d2939); font-size: 13px; font-weight: 700; }
        .pos-display-advanced > summary small { color: var(--posx-muted, #667085); font-size: 12px; }
        .pos-display-advanced-body { padding: 4px 14px 14px; border-top: 1px solid var(--posx-line, #e4e7ec); }
        .pos-queue-preference-settings { padding: 10px 0 0; }
        .pos-settings-info-note {
          min-height: 42px; padding: 9px 12px; border: 1px solid var(--posx-info-line, #b5d4f4); border-radius: 9px;
          display: flex; align-items: center; gap: 10px; color: var(--posx-info-text, #163b66);
          background: var(--posx-info-bg, #e6f4ff); font-size: 12px;
        }
        .pos-settings-info-note svg { flex: none; color: var(--pos-accent, #1677ff); font-size: 17px; }
        .pos-display-diagnostics { color: var(--posx-muted, #667085); font-size: 12px; }
        .pos-display-diagnostics > summary { cursor: pointer; width: fit-content; }
        .pos-display-chip-list { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 8px; }
        .pos-display-chip-list > span { padding: 5px 8px; border: 1px solid var(--posx-line, #d9e2ef); border-radius: 8px; background: var(--posx-surface, #fff); }
        .pos-settings-row-card { padding: 0 16px; }
        .pos-settings-row {
          min-height: 88px; display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 20px; align-items: center; padding: 14px 0;
        }
        .pos-settings-row + .pos-settings-row { border-top: 1px solid var(--posx-line, #e4e7ec); }
        .pos-settings-row-copy { min-width: 0; }
        .pos-settings-row-title { color: var(--posx-ink, #1d2939); font-size: 14px; font-weight: 700; }
        .pos-settings-row-description { margin-top: 3px; color: var(--posx-ink2, #475467); font-size: 13px; }
        .pos-settings-row-note,
        .pos-settings-row-action-note { margin-top: 4px; color: var(--posx-muted, #667085); font-size: 11px; }
        .pos-settings-row-actions { display: flex; align-items: center; justify-content: flex-end; gap: 10px; flex-wrap: wrap; }
        .pos-settings-row-action-note { max-width: 240px; margin-top: 0; text-align: right; }
        .pos-settings-switch { padding: 0; border: 0; background: transparent; box-shadow: none; display: inline-flex; align-items: center; gap: 10px; cursor: pointer; }
        .pos-settings-switch-track { position: relative; width: 44px; height: 24px; border-radius: 999px; background: #bfbfbf; transition: background .18s ease; }
        .pos-settings-switch-track i { position: absolute; top: 3px; left: 3px; width: 18px; height: 18px; border-radius: 50%; background: var(--posx-surface, var(--app-surface)); box-shadow: 0 1px 3px rgba(0,0,0,.2); transition: transform .18s ease; }
        .pos-settings-switch[aria-checked="true"] .pos-settings-switch-track { background: var(--pos-accent, #1677ff); }
        .pos-settings-switch[aria-checked="true"] .pos-settings-switch-track i { transform: translateX(20px); }
        .pos-settings-printer-card { display: flex; flex-direction: column; gap: 16px; }
        .pos-settings-printer-card > section { margin-bottom: 0 !important; }
        .pos-settings-tools { padding-top: 14px; border-top: 1px solid var(--posx-line, #e4e7ec); }
        .pos-settings-tool-actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 10px; }
        .pos-settings-device-card { padding-bottom: 12px; }
        .pos-settings-device-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0; }
        .pos-settings-device-grid > div { min-width: 0; padding: 4px 20px 10px 0; }
        .pos-settings-device-grid > div + div { padding-left: 20px; border-left: 1px solid var(--posx-line, #e4e7ec); }
        .pos-settings-device-value { margin-top: 7px; color: var(--posx-ink2, #475467); font-size: 13px; line-height: 1.7; }
        .pos-settings-device-foot { margin-top: 8px; padding-top: 12px; border-top: 1px solid var(--posx-line, #e4e7ec); display: flex; align-items: center; justify-content: space-between; gap: 12px; }
        .pos-settings-device-foot .pos-settings-info-note { flex: 1; border: 0; background: transparent; padding-left: 0; }
        .pos-settings-unpair { padding: 8px 10px; border: 0; background: transparent; box-shadow: none; color: var(--posx-danger-text, #cf1322); font-size: 13px; cursor: pointer; }
        .pos-settings-unpair:hover { background: var(--posx-danger-bg, #fff1f0); }
        @media (max-width: 767px) {
          /* คงโครง app-shell เหมือนจอใหญ่ (height/overflow ตั้งไว้แล้วด้านบน) —
             สลับแค่ทิศ: แถบงานลงไปอยู่ล่างให้นิ้วโป้งถึง */
          .pos-page { flex-direction: column-reverse; }
          /* มือถือเลื่อนทีเดียวจบทั้งก้อน (หัวร้าน + ตะกร้า + ช่องจ่ายเงิน) เหลือแถบงาน
             ตรึงล่างสุดอย่างเดียว — บนจอแคบสองคอลัมน์จะวางซ้อนกัน ถ้าให้แต่ละคอลัมน์
             เลื่อนในตัวเองจะได้แถบเลื่อนซ้อนสองอันในจอเดียว ซึ่งหาของยากกว่ามาก
             และหัวร้าน/ช่อง PIN ที่ตรึงไว้ก็กินความสูงที่มีน้อยอยู่แล้วไปเปล่า ๆ */
          .pos-body { overflow-y: auto; -webkit-overflow-scrolling: touch; }
          /* จอเล็ก = แท็บเล็ต/มือถือ ย้ายแถบไปล่างให้นิ้วโป้งถึง
             ต้องเผื่อ safe-area: บนมือถือจริงแถบระบบ/ปุ่มย้อนกลับทับพื้นที่ล่างของ
             viewport อยู่ ถ้าชิด bottom:0 เฉย ๆ ตัวหนังสือใต้ไอคอนจะโดนกินหายไปครึ่ง */
          .pos-rail { width: 100%; flex-direction: row; border-right: none; border-top: 1px solid var(--pos-line, var(--posx-line, #eee));
                      position: sticky; bottom: 0; z-index: 20;
                      padding-bottom: calc(10px + env(safe-area-inset-bottom, 0px)); }
          /* ปล่อยให้สูงตามเนื้อหา — ความสูงตายตัว 56px เหลือที่ให้บรรทัดล่างแค่ 2px
             ซึ่งไม่พอสำหรับสระ/วรรณยุกต์ไทย (เช่น "ตั้งค่า") */
          .pos-rail button { flex: 1; height: auto; min-height: 52px; padding: 6px 2px; }
          .pos-header { align-items: flex-start !important; flex-direction: column; }
          .pos-header-actions { width: 100%; flex-wrap: wrap; }
          .pos-header-actions select { flex: 1 1 160px; min-width: 0 !important; }
          /* !important เพราะ grid นี้ตั้ง flex/gridTemplateColumns เป็น inline style
             ซึ่งชนะ stylesheet ตามปกติ · flex:none ให้สูงตามเนื้อหา ไม่ยัดลงพื้นที่ที่เหลือ */
          .pos-main-grid { grid-template-columns: minmax(0, 1fr) !important; flex: none !important; }
          /* คอลัมน์ไม่เลื่อนเองแล้ว — ปล่อยให้ยาวไปตามเนื้อหา แล้วให้ .pos-body เลื่อนทีเดียว */
          .pos-pane { overflow: visible; }
          .pos-payment-row, .pos-refund-row { grid-template-columns: minmax(0, 1fr) !important; }
          .pos-payment-row > *, .pos-refund-row > * { width: 100%; min-width: 0 !important; }
          .pos-ret-pending-row { grid-template-columns: minmax(0, 1fr) !important; }
          .pos-ret-pending-actions { justify-content: stretch; }
          .pos-ret-pending-actions > * { flex: 1 1 0; }
          .pos-rail-count { margin-top: 2px; }
          .pos-help-popover { position: fixed; top: 88px; left: 16px !important; right: 16px !important;
            width: auto; max-height: calc(100dvh - 176px); overflow: auto; }
          .pos-device-settings { gap: 22px; padding-bottom: 18px; }
          .pos-display-overview { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; padding: 12px; }
          .pos-display-overview-title { grid-column: 1 / -1; padding: 0; }
          .pos-display-metric { padding: 8px; border: 1px solid var(--posx-line, #e4e7ec); border-radius: 8px; flex-direction: column; align-items: flex-start; gap: 2px; }
          .pos-display-identify { grid-column: 1 / -1; width: 100%; margin-left: 0; }
          .pos-display-role-list { grid-template-columns: minmax(0, 1fr); gap: 12px; }
          .pos-display-role-card { padding: 18px; }
          .pos-display-role-head { min-height: 0; }
          .pos-display-role-controls { grid-template-columns: minmax(0, 1fr); row-gap: 12px; margin-top: 18px; }
          .pos-display-preview-button { width: 100%; }
          .pos-display-multi-queue { grid-template-columns: minmax(0, 1fr); }
          .pos-display-multi-queue-row { align-items: stretch; flex-direction: column; }
          .pos-display-role-foot { align-items: flex-start; flex-direction: column; }
          .pos-display-advanced > summary { position: relative; align-items: flex-start; flex-direction: column; gap: 3px; padding-right: 42px; }
          .pos-display-advanced > summary::after { position: absolute; right: 16px; }
          .pos-settings-row { grid-template-columns: minmax(0, 1fr); gap: 12px; }
          .pos-settings-row-actions { justify-content: flex-start; }
          .pos-settings-row-action-note { max-width: none; width: 100%; text-align: left; }
          .pos-settings-tool-actions > button { flex: 1 1 180px; }
          .pos-settings-device-grid { grid-template-columns: minmax(0, 1fr); gap: 14px; }
          .pos-settings-device-grid > div { padding: 0; }
          .pos-settings-device-grid > div + div { padding: 14px 0 0; border-left: 0; border-top: 1px solid var(--posx-line, #e4e7ec); }
          .pos-settings-device-foot { align-items: stretch; flex-direction: column; }
          .pos-settings-unpair { min-height: 44px; width: 100%; }
        }
      `}</style>

      <nav className="pos-rail" aria-label={posText("งานในจอขาย")}>
        {visiblePosTabs.map((item) => (
          <button
            key={item.key}
            onClick={() => switchTab(item.key)}
            aria-current={tab === item.key}
            title={item.label}
          >
            <span className="pos-rail-icon" aria-hidden="true"><PosTabIcon tab={item.key} /></span>
            <span>{item.label}</span>
            {item.key === "incoming" && incomingFeedHealth.status === "STALE" && (
              <span className="pos-rail-count pos-rail-count--pending" title={posText("ตรวจสอบออร์เดอร์เข้าไม่ได้")}>
                !
              </span>
            )}
            {item.key === "incoming" && incomingFeedHealth.status !== "STALE" && incomingWaitingCount > 0 && (
              <span className="pos-rail-count pos-rail-count--pending">
                {incomingWaitingCount}
              </span>
            )}
            {item.key === "returns" && shiftReturnSummary.pendingCount > 0 && (
              <span className="pos-rail-count pos-rail-count--pending">
                {posText("ค้าง") + " "}{shiftReturnSummary.pendingCount}
              </span>
            )}
            {item.key === "returns" && shiftReturnSummary.pendingCount === 0 && shiftReturnSummary.count > 0 && (
              <span className="pos-rail-count pos-rail-count--normal">
                {shiftReturnSummary.count}
              </span>
            )}
          </button>
        ))}
        <PosGuideAssistant variant="rail" className="pos-guide-rail" />
      </nav>

      <div className="pos-body">
      <header className="pos-card pos-topbar">
        <div className="pos-shop">
          <div className="pos-shop-mark">
            {(session?.location?.name ?? "?").trim().charAt(0) || "?"}
          </div>
          <div style={{ minWidth: 0 }}>
            <div className="pos-shop-name">
              {loadingSession && !session ? posText("กำลังเชื่อมต่อ…") : session?.location?.name ?? posText("ยังไม่ทราบสาขา")}
            </div>
            <div className="pos-chips">
              {session?.location && <span className="pos-chip">{posText("สาขา") + " "}{session.location.branchCode}</span>}
              {session && <span className="pos-chip">{session.device.code}</span>}
              {session && (
                <span className={`pos-chip${currentScanContext === "DISABLED" ? "" : " pos-chip--ok"}`}>
                  Scanner: {hidCapturing ? posText("กำลังรับข้อมูล…") : posText(SCAN_CONTEXT_LABEL_TH[currentScanContext])}
                  {session.device.scanner.mode === "PREFIX" ? ` · ${session.device.scanner.prefixKey}` : posText(" · ตาม Focus")}
                </span>
              )}
              {session?.device.registeredPosNo && (
                <span className="pos-chip">POS#{session.device.registeredPosNo}</span>
              )}
              {session?.shift ? (
                <span className="pos-chip pos-chip--ok">{posText("กะเปิดอยู่")}</span>
              ) : (
                <span className="pos-chip pos-chip--warn">{posText("ยังไม่เปิดกะ")}</span>
              )}
            </div>
          </div>
        </div>

        {/* ผู้ขาย + PIN ต้องอยู่ตรงนี้ ติดจอตลอด ห้ามอยู่ในบล็อกที่ซ่อนตัวเองตาม
            สถานะ: canSell เป็นจริงทันทีที่ pin มีตัวอักษรตัวแรก ถ้าช่องอยู่ในบล็อก
            แบบนั้น มันจะหายไปตั้งแต่พิมพ์ตัวแรก โฟกัสหลุด แล้ว PIN ที่ส่งไปเหลือ
            ตัวเดียว → server ตอบ "PIN ไม่ถูกต้อง" ทั้งที่พนักงานพิมพ์ถูก */}
        <div className="pos-header-actions" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          {!embedded && <PosConnectionStatus apiStatus={incomingApiStatus} />}
          {!embedded && <DesktopUpdateMenu />}
          {!embedded && session?.businessArchetype === "restaurant" && (
            <button
              onClick={() => window.location.assign("/pos/restaurant")}
              style={{ flex: "none", height: 44, padding: "0 12px", color: "var(--pos-accent)" }}
            >
              {posText("← กลับโต๊ะร้านอาหาร") + " "}</button>
          )}
          {desktopClient && (
            <button
              onClick={() => window.location.assign("/pos/app")}
              style={{ flex: "none", height: 44, padding: "0 12px", color: "var(--posx-info-text, #1677ff)" }}
            >
              {posText("← หน้า POS ใหม่") + " "}</button>
          )}
          <select
            ref={cashierSelectRef}
            value={cashierId}
            onChange={(e) => { setCashierId(e.target.value); setPin(""); }}
            /* 16px ไม่ใช่ 13px — iOS Safari ซูมหน้าจอเข้าเองตอนโฟกัสช่องที่ฟอนต์เล็กกว่า
               16px แล้วเลย์เอาต์เพี้ยนทั้งหน้า · ลดขนาดที่ความสูงแทน (44px = เป้ากดขั้นต่ำ)
               flex:1 + minWidth:0 ให้ชื่อยาวตัดด้วย … แทนที่จะดันช่อง PIN ตกบรรทัด */
            style={{ flex: 1, minWidth: 0, height: 44, fontSize: 16, padding: "0 10px" }}
            aria-label={posText("ผู้ขาย")}
          >
            <option value="">{posText("เลือกผู้ขาย")}</option>
            {(session?.cashiers ?? []).map((c) => (
              <option key={c.id} value={c.id} disabled={!c.hasPin}>
                {c.name || c.email}
                {c.isPharmacist ? posText(" (ภก.)") : ""}
                {c.hasPin ? "" : posText(" — ยังไม่ตั้ง PIN")}
              </option>
            ))}
          </select>
          <input
            ref={pinRef}
            type="password"
            inputMode="numeric"
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/[^0-9]/g, ""))}
            onBlur={() => { if (tab === "shift") void refreshExpenses(); }}
            maxLength={8}
            placeholder="PIN"
            aria-label={posText("PIN ของผู้ขาย")}
            /* 78px พอสำหรับ 4 หลัก · fontSize 16 บังคับด้วยเหตุผลเดียวกับ select ด้านบน */
            style={{ width: 78, flex: "none", height: 44, fontSize: 16, padding: "0 10px", textAlign: "center" }}
          />
          <PosHelp title={posText("PIN ผู้ขาย")} align="right">
            {posText("ใช้ยืนยันตัวผู้ทำรายการและตรวจสิทธิ์ทุกครั้ง ไม่ใช่ PIN ของเครื่อง และจะไม่ถูกเก็บไว้หลังรีเฟรชหน้า") + " "}</PosHelp>
          {receipt && (
            <button disabled={receiptPrinter.disabled} title={receiptPrinter.state?.message} onClick={() => void printReceipt(false)} style={{ padding: "8px 12px", fontSize: 12 }}>
              {posText("พิมพ์บิลล่าสุด") + " "}</button>
          )}
        </div>
      </header>

      {receipt && receiptPrinter.disabled && !receiptModalOpen && !justSold && <ReceiptPrinterStatus />}
      {sessionError && !tokenRejected && (
        <PosDismissibleAlert key={sessionError} style={{ background: "var(--posx-danger-bg, #fdecea)", color: "var(--posx-danger-text, #611a15)", padding: 12, borderRadius: 8 }} onClose={() => setSessionError("")}>
          {posText("เชื่อมต่อไม่ได้:") + " "}{sessionError}{" "}
          <button onClick={() => void loadSession()} style={{ padding: "2px 10px" }}>{posText("เชื่อมต่อใหม่")}</button>
        </PosDismissibleAlert>
      )}

      {/* บอกให้ชัดว่าขาดอะไรถึงยังขายไม่ได้ — เดิมจอเงียบ คนหน้าร้านเดาเองไม่ถูก
          ช่องเลือกผู้ขาย/PIN อยู่ในนี้เลย เพราะรีเฟรชหน้าทีไร PIN หายจากหน่วยความจำ
          ถ้าให้ไปหาในแท็บตั้งค่าคือเพิ่มคลิกให้กับสิ่งที่ต้องทำบ่อยที่สุดหลังรีเฟรช */}
      {session && !canSell && tab === "sell" && (
        <PosDismissibleAlert style={{ background: "var(--posx-surface, #fff)", padding: 12, borderRadius: 8 }}>
          <div style={{ fontWeight: 500, marginBottom: 6 }}>{posText("ยังขายไม่ได้ — เหลืออีก:")}</div>
          <ol style={{ margin: 0, paddingLeft: 20, fontSize: 14, lineHeight: 1.9 }}>
            {!anyCashierHasPin && (
              <li>
                {posText("ยังไม่มีพนักงานคนไหนตั้ง PIN — ตั้งที่")}{" "}
                <a href="/admin/pos-devices">{posText("แอดมิน → เครื่องขาย + PIN")}</a>
              </li>
            )}
            {anyCashierHasPin && (!cashierId || !pin) && <li>{posText("เลือกผู้ขายและใส่ PIN ที่แถบด้านบน")}</li>}
            {!session.shift && (
              <li>
                {posText("เปิดกะ พร้อมระบุเงินตั้งต้นในลิ้นชัก —")}{" "}
                <button onClick={() => switchTab("shift")} style={{ padding: "2px 10px", fontSize: 13 }}>{posText("ไปที่แท็บกะ")}</button>
              </li>
            )}
          </ol>
        </PosDismissibleAlert>
      )}
      {notice && (
        <PosDismissibleAlert key={`${notice.type}:${notice.text}`} className={`pos-note ${notice.type === "ok" ? "pos-note--ok" : "pos-note--err"}`} onClose={() => setNotice(null)}>
          {notice.text}
        </PosDismissibleAlert>
      )}
      {/* เสียงที่ถูกเบราว์เซอร์บล็อกต้องเห็นได้ — ไม่งั้นแคชเชียร์อ่านว่า "ไม่มีออร์เดอร์เข้า"
          ทั้งที่จริงคือ "มีแต่ไม่มีเสียง" · เกิดทุกครั้งที่รีเฟรชหน้าหรือแท็บเล็ตรีบูต */}
      {alerts.blocked && (session?.businessArchetype === "restaurant" || pickupQueueActive) && (
        <PosDismissibleAlert className="pos-note pos-note--err" role="status">
          {posText("เสียงเตือนออร์เดอร์เข้าถูกบล็อกอยู่ · แตะที่หน้าจอหนึ่งครั้งเพื่อเปิดเสียง") + " "}</PosDismissibleAlert>
      )}
      {hasPendingOrderWrite && (
        <PosDismissibleAlert style={{ background: "var(--posx-warn-bg, #fff7e6)", color: "var(--posx-warn-text, #874d00)", padding: 12, borderRadius: 8, border: "1px solid var(--posx-warn-line, #ffd591)" }}>
          {posText("ล็อกรายการไว้เพื่อกู้รายการเดิม กรุณากด") + " "}{hasPendingDepositSale ? posText("“สร้างบิล + รับมัดจำ”") : posText("“ชำระเงิน”")} {" " + posText("ซ้ำ ระบบจะตรวจคีย์เดิมก่อนและไม่สร้างบิลหรือรับเงินซ้ำ") + " "}</PosDismissibleAlert>
      )}
      <div
        className={`pos-main-grid${tab === "boardgame" ? " pos-main-grid--boardgame" : ""}${tab === "sell" ? " pos-main-grid--sell" : ""}`}
        style={{
          display: "grid",
          gridTemplateColumns: tab === "sell" ? "minmax(0,64fr) minmax(380px,36fr)" : "minmax(0,1fr)",
          gap: 12,
          flex: 1,
          minHeight: 0,
        }}
      >
      <section className={`pos-card pos-pane pos-work-panel${tab === "sell" ? " pos-sale-basket" : ""}${tab === "returns" ? " pos-returns-workspace" : ""}`}>
      {tab === "returns" && (
        <header className="pos-returns-header">
          <div>
            <div className="pos-returns-header-title">
              <h2>{posText("คืนสินค้า")}</h2>
              <PosHelp title={posText("คืนสินค้าและคืนเงินจริง")}>
                {posText("คืนสินค้าจะบันทึกของกลับก่อน เงินสดถือว่าคืนทันที ส่วน QR บัตร โอน และวอลเล็ทต้องกรอกเลขอ้างอิงเพื่อยืนยันคืนเงินจริงอีกครั้ง") + " "}
              </PosHelp>
            </div>
            <p>{posText("ขั้นที่ 1 — ค้นหาใบเสร็จเดิมก่อน")}</p>
          </div>
          <div className="pos-returns-header-status">
            {session?.shift && <span>{posText("กะนี้คืนแล้ว") + " "}{shiftReturnSummary.count} {" " + posText("บิล · ฿")}{baht(shiftReturnSummary.total)}</span>}
            {shiftReturnSummary.pendingCount > 0 && (
              <button type="button" className="pos-ret-btn" onClick={openPendingRefundQueue}>
                {posText("รอยืนยันคืนเงินจริง") + " "}{shiftReturnSummary.pendingCount} {" " + posText("รายการ")}
              </button>
            )}
          </div>
        </header>
      )}
      {/* บิลเก่าอยู่แท็บ "คืน" — ตะกร้าที่กำลังขายไม่ถูกดันหาย และคอลัมน์ขวา
          (ยอด + ปุ่มชำระ) ยังอยู่ที่เดิม กดจ่ายให้ลูกค้าคนแรกได้ระหว่างค้นบิลคืนของ */}
      {tab === "returns" && (<>
          <div className="pos-ret pos-returns-main">
            <div className="pos-returns-search-heading">
              <h3>{posText("ค้นบิลย้อนหลัง")}</h3>
              <p>{posText("ไม่รู้เลขใบเสร็จก็หาได้: ยิงบาร์โค้ดสินค้า, พิมพ์ SKU, ชื่อสมาชิก, รหัสสมาชิก หรือเบอร์โทร · เมื่อมีคำค้น ระบบจะค้นย้อนหลังทุกช่องทางและทุกสาขาในร้านให้")}</p>
            </div>
            <div className="pos-ret-hint">
              <span className="pos-ret-hint-icon" aria-hidden="true">🧾</span>
              <div>
                <div className="pos-ret-hint-title">{posText("ขั้นที่ 1 — ค้นหาใบเสร็จเดิมก่อน")}</div>
                <div className="pos-ret-hint-body">{posText("พิมพ์หรือยิงข้อมูลในช่องค้นด้านล่างนี้ก่อนทุกครั้ง ถ้าเจอบิลแล้ว ให้คืนจากใบเสร็จแทนการคืนไม่มีใบเสร็จ")}</div>
              </div>
            </div>
            <div className="pos-ret-search">
              <button type="button" className="pos-ret-toggle" onClick={() => setRecentOpen((v) => !v)}>
                {recentOpen ? "▾" : "▸"} {returnReceiptFilter === "pending" ? posText("บิลที่ยังค้างยืนยัน") : posText("บิลล่าสุด")} ({visibleRecentReceipts.length})
              </button>
              <div className="pos-ret-search-field">
                <label htmlFor="pos-recent-sales-query">{posText("ค้นบิลย้อนหลัง")}</label>
                <input
                  id="pos-recent-sales-query"
                  value={recentSalesQuery}
                  onChange={(e) => setRecentSalesQuery(e.target.value)}
                  placeholder={posText("ค้นเลขบิล / barcode สินค้า / SKU / สมาชิก / เบอร์โทร")}
                />
              </div>
            </div>
            {visibleRecentReceipts.length > 0 && (
              <div className="pos-ret-list" style={{ display: recentOpen ? "flex" : "none" }}>
                {visibleRecentReceipts.map((row, idx) => {
                  const soldOnThisDevice = Boolean(row.posDeviceId) && row.posDeviceId === session?.device.id;
                  const crossBranch = Boolean(
                    row.saleLocationId && session?.location?.id && row.saleLocationId !== session.location.id
                  );
                  const refundSummary = getReceiptRefundSummary(row);
                  const latestReturnEvent = [...(row.returnEvents ?? [])]
                    .filter((event) => !event.isVoid)
                    .sort((a, b) => new Date(b.returnedAt).getTime() - new Date(a.returnedAt).getTime())[0];
                  // บิลที่คืนครบทุกชิ้นแล้วแต่สถานะยังเป็น COMPLETED ก็ไม่มีอะไรให้คืนต่อ
                  const canReturn =
                    Boolean(row.orderId) &&
                    row.returnEligible !== false &&
                    row.orderStatus !== "RETURNED" &&
                    row.lines.some((line) => (line.refundablePackQty ?? 0) > 0);
                  const panelOpen = canReturn && returnPanelOrderId === row.orderId;
                  const historyOpen = historyOrderId === row.orderId;
                  const refundPaymentOptions = getRefundPaymentOptions(row);
                  const requestedRefundMethod = row.orderId
                    ? preferredRefundMethods[row.orderId] ?? ""
                    : "";
                  const selectedRefundMethod = refundPaymentOptions.some((option) => option.method === requestedRefundMethod)
                    ? requestedRefundMethod
                    : "";
                  const needsRefundMethodChoice = refundPaymentOptions.length > 1 && !selectedRefundMethod;
                  // void = ยางลบของกะนี้ ไม่ใช่ประตูลบยอดขายย้อนหลัง (server บังคับซ้ำอีกชั้น)
                  const canVoid =
                    soldOnThisDevice &&
                    Boolean(row.orderId) &&
                    !row.voidedAt &&
                    row.orderStatus !== "RETURNED" &&
                    Boolean(session?.shift) &&
                    row.shiftId === session?.shift?.id;
                  // แถบสีข้างซ้าย + ป้ายกลม อ่านสถานะได้ก่อนอ่านตัวหนังสือ
                  // ยกเลิก ≠ คืนแล้ว — คนอ่านรายงานต้องแยกออกตั้งแต่ตรงนี้
                  const statusKind = row.voidedAt ? "void" : row.orderStatus === "RETURNED" ? "returned" : "ok";
                  const statusLabel = row.voidedAt ? posText("ยกเลิกแล้ว") : row.orderStatus === "RETURNED" ? posText("คืนแล้ว") : posText("สำเร็จ");
                  return (
                  <article
                    key={row.orderId ?? `recent-${idx}`}
                    ref={(node) => {
                      if (!row.orderId) return;
                      receiptCardRefs.current[row.orderId] = node;
                    }}
                    className={`pos-ret-card pos-ret-card--${statusKind}${highlightedReceiptOrderId === row.orderId ? " pos-ret-card--highlight" : ""}`}
                  >
                    <div className="pos-ret-head">
                      <div style={{ minWidth: 0 }}>
                        <div className="pos-ret-id">
                          <span className="pos-ret-docno">{row.docNo ?? row.orderId ?? posText("บิล POS")}</span>
                          {row.orderStatus && (
                            <span className={`pos-ret-pill pos-ret-pill--${statusKind}`}>{statusLabel}</span>
                          )}
                          {row.offlineTenderedAt && (
                            <span className="pos-ret-pill pos-ret-pill--ok">{posText("ออฟไลน์ · ซิงก์แล้ว")}</span>
                          )}
                        </div>
                        {/* ย่อเหลือบรรทัดเดียว — รายการบิลมีไว้ให้ "หาบิลเจอ" ไม่ใช่ให้อ่านทั้งใบ
                            เลขอ้างอิงการชำระเงินอ่านได้ในใบเสร็จ ไม่ต้องกินที่ตรงนี้ */}
                        <div className="pos-ret-meta">
                          {row.atIso ? new Date(row.atIso).toLocaleString(posText.locale) : row.at} · {row.payments.length > 1 ? posText("จ่ายหลายวิธี") : row.payments[0] ? posPaymentMethodLabel(row.payments[0].method, posText.language) : row.paymentLabel} · {row.lines.slice(0, 2).map((line) => `${line.packQty}× ${receiptVariantLabel(line)}`).join(" · ")}
                          {row.lines.length > 2 ? ` · +${row.lines.length - 2}` : ""}
                        </div>
                        {(row.memberNo || row.memberName || row.memberPhone) && (
                          <div className="pos-ret-store">
                            {posText("สมาชิก") + " "}{row.memberNo ?? "—"} · {row.memberName ?? posText("ไม่ระบุชื่อ")}{row.memberPhone ? ` · ${row.memberPhone}` : ""}
                          </div>
                        )}
                        <div className={`pos-ret-store${crossBranch ? " pos-ret-store--offsite" : ""}`}>
                          {posText("ช่องทาง") + " "}{row.sourceChannel ?? "pos"} {" " + posText("· ขายที่") + " "}{row.storeName ?? posText("ไม่ทราบสาขา")}{row.branchCode ? ` (${row.branchCode})` : ""}{row.posLabel ? ` · POS#${row.posLabel}` : ""}
                          {row.returnBlockedReason === "MARKETPLACE_MANAGED"
                            ? posText(" · ต้องคืนผ่าน marketplace ต้นทาง")
                            : crossBranch
                              ? posText(" · คืนข้ามสาขาต้องให้ผู้มีสิทธิ์คนที่สองอนุมัติ")
                              : !soldOnThisDevice && row.sourceChannel === "pos"
                                ? posText(" · เป็นบิลจาก POS เครื่องอื่นในสาขาเดียวกัน")
                                : ""}
                        </div>
                      </div>
                      <div className="pos-ret-money">
                        <div className="pos-ret-money-label">
                          {refundSummary.hasReturnActivity ? posText("ยอดขายเดิม") : posText("ยอดบิล")}
                        </div>
                        <div className="pos-ret-money-total">฿{baht(row.total)}</div>
                        {refundSummary.hasReturnActivity && (
                          <div className="pos-ret-money-net">{posText("เหลือสุทธิ ฿")}{baht(refundSummary.remainingAfterRefund)}</div>
                        )}
                      </div>
                    </div>

                    {refundSummary.hasReturnActivity && (
                      <div className="pos-ret-summary">
                        <span>{posText("บิลขายเดิม") + " "}<b>฿{baht(row.total)}</b></span>
                        <span className="pos-ret-summary-sep">·</span>
                        <span>{posText("คืนแล้ว") + " "}<b>฿{baht(refundSummary.refundedTotal)}</b></span>
                        <span className="pos-ret-summary-sep">·</span>
                        <span>{posText("คงเหลือหลังคืน") + " "}<b className="pos-ret-summary-ok">฿{baht(refundSummary.remainingAfterRefund)}</b></span>
                        {refundSummary.pendingRefundTotal > 0 && (
                          <>
                            <span className="pos-ret-summary-sep">·</span>
                            <span>{posText("รอยืนยันคืนเงินจริง") + " "}<b>฿{baht(refundSummary.pendingRefundTotal)}</b></span>
                          </>
                        )}
                      </div>
                    )}

                    {(row.refunds ?? []).length > 0 && (
                      <div className="pos-ret-refunds">
                        {(row.refunds ?? []).map((refund) => (
                          <div className="pos-ret-refund-row" key={refund.id}>
                            <span className="pos-ret-refund-method">
                              {posPaymentMethodLabel(refund.method, posText.language)} · ฿{baht(refund.amount)}
                            </span>
                            <span className={`pos-ret-refund-status${refund.status === "COMPLETED" ? " pos-ret-refund-status--ok" : ""}`}>
                              {refund.status === "COMPLETED" ? posText("คืนแล้ว") : posText("รอยืนยัน")}
                            </span>
                            {refund.status === "PENDING" ? (
                              <span className="pos-ret-refund-settle">
                                <input
                                  value={settlementRefs[refund.id] ?? ""}
                                  onChange={(event) => setSettlementRefs((cur) => ({ ...cur, [refund.id]: event.target.value }))}
                                  placeholder={posText("เลขอ้างอิงจากธนาคาร/เครื่องบัตร (บังคับ)")}
                                />
                                <button
                                  className="pos-ret-btn pos-ret-btn--sm"
                                  onClick={() => void completeRefundSettlement(row, refund)}
                                  disabled={busy}
                                >
                                  {posText("ยืนยันคืนแล้ว") + " "}</button>
                              </span>
                            ) : (
                              <span className="pos-ret-refund-note">
                                {refund.externalRef ? posText("อ้างอิง {v0}", { v0: refund.externalRef }) : posText("บันทึกคืนสำเร็จแล้ว")}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    {/* ปุ่มมีลำดับชั้น: หลัก(ทึบ) = ดูใบ · รอง(โปร่ง) = กางส่วนขยาย · แดง = ยกเลิก */}
                    <div className="pos-ret-actions">
                      <button
                        className="pos-ret-btn pos-ret-btn--primary"
                        onClick={() => {
                          setReceipt(row);
                          setReceiptModalOpen(true);
                          window.localStorage.setItem(LAST_RECEIPT_KEY, JSON.stringify(row));
                        }}
                      >
                        {refundSummary.hasReturnActivity ? posText("ดูใบขายเดิม") : posText("ดู/พิมพ์")}
                      </button>
                      {latestReturnEvent && (
                        <button
                          type="button"
                          className="pos-ret-btn pos-ret-btn--warn"
                          onClick={() => openReturnEventReceipt(row, latestReturnEvent)}
                        >
                          {posText("ดูใบรับคืนล่าสุด") + " "}</button>
                      )}
                      <button
                        className={`pos-ret-btn${historyOpen ? " pos-ret-btn--open" : ""}`}
                        onClick={() => setHistoryOrderId((cur) => (cur === row.orderId ? null : row.orderId ?? null))}
                      >
                        {historyOpen ? posText("▾ ซ่อนประวัติบิล") : posText("▸ ดูประวัติบิล ({v0})", { v0: 1 + (row.returnEvents?.length ?? 0) })}
                      </button>
                      {canReturn && (
                        <button
                          className={`pos-ret-btn${panelOpen ? " pos-ret-btn--open" : ""}`}
                          onClick={() =>
                            setReturnPanelOrderId((cur) => (cur === row.orderId ? null : row.orderId ?? null))
                          }
                        >
                          {panelOpen ? posText("▾ คืน/เปลี่ยนสินค้า") : posText("▸ คืน/เปลี่ยนสินค้า")}
                        </button>
                      )}
                      {!canReturn && (
                        <span className="pos-ret-note">
                          {row.returnBlockedReason === "MARKETPLACE_MANAGED" ? posText("คืนผ่าน marketplace ต้นทาง")
                            : row.voidedAt ? posText("ยกเลิกบิลแล้ว")
                            : row.orderStatus === "RETURNED" ? posText("คืนแล้วทั้งบิล")
                            : posText("คืนครบทุกรายการแล้ว")}
                        </span>
                      )}
                      {/* ยกเลิกบิล (7.97) — เฉพาะบิลในกะที่ยังเปิดและยังไม่เคยคืน/ยกเลิก
                          บิลของกะที่ปิดไปแล้วต้องเดินทางการคืนสินค้าแทน เพราะเงินถูกนับส่งไปแล้ว */}
                      {canVoid && (
                        <button
                          className={`pos-ret-btn pos-ret-btn--danger${voidTarget === row.orderId ? " pos-ret-btn--open" : ""}`}
                          onClick={() => setVoidTarget((cur) => (cur === row.orderId ? null : row.orderId ?? null))}
                        >
                          {posText("ยกเลิกบิล") + " "}</button>
                      )}
                    </div>

                    {/* ฟอร์มคืนสินค้ากางเฉพาะบิลที่กดเปิด และเปิดได้ทีละใบ
                        เดิมกางทุกใบตลอดเวลา — 3 บิลก็เลื่อนจอหาไม่เจอแล้ว */}
                    {panelOpen && (
                      <div className="pos-ret-expand">
                        <div className="pos-ret-reason">
                          <select
                            ref={returnReasonSelectRef}
                            value={returnReasonCodes[row.orderId!] ?? ""}
                            onChange={(e) => setReturnReasonCodes((cur) => ({ ...cur, [row.orderId!]: e.target.value }))}
                          >
                            <option value="">{posText("เลือกประเภทเหตุผล")}</option>
                            {RETURN_REASON_OPTIONS(posText).map((opt) => (
                              <option key={opt.key} value={opt.key}>{opt.label}</option>
                            ))}
                          </select>
                          <input
                            ref={returnNoteInputRef}
                            value={returnNotes[row.orderId!] ?? ""}
                            onChange={(e) => setReturnNotes((cur) => ({ ...cur, [row.orderId!]: e.target.value }))}
                            placeholder={posText("รายละเอียดเหตุผล (บังคับและแสดงในประวัติ)")}
                          />
                        </div>
                        {["DAMAGED", "QUALITY_ISSUE"].includes(returnReasonCodes[row.orderId!] ?? "") && (
                          <div className="pos-stock-confirm-note" role="note">
                            {posText("ของที่รับคืนจะกลับเข้าสต็อกพร้อมขาย ถ้าขายต่อไม่ได้ ให้แยกไว้และแจ้งหัวหน้าให้ตัดออกที่หน้าของเสีย")}
                          </div>
                        )}
                        {refundPaymentOptions.length > 0 && (
                          <div className="pos-ret-method">
                            <label className="pos-ret-method-label">
                              <span style={{ display: "inline-flex", alignItems: "center" }}>
                                {posText("คืนเงินจากช่องทางใดก่อน") + " "}<PosHelp title={posText("ลำดับช่องทางคืนเงิน")}>
                                  {posText("ใช้เมื่อบิลเดิมจ่ายหลายวิธี เลือกว่าจะคืนจากยอดเงินสด QR บัตร หรือช่องทางใดก่อน ระบบจะไม่คืนเกินยอดที่เคยรับในแต่ละช่องทาง") + " "}</PosHelp>
                              </span>
                              {refundPaymentOptions.length === 1 ? (
                                <span className="pos-ret-method-single">
                                  {posPaymentMethodLabel(refundPaymentOptions[0].method, posText.language)} {" " + posText("· คืนได้อีก ฿")}{baht(refundPaymentOptions[0].available)}
                                </span>
                              ) : (
                                <select
                                  ref={refundMethodSelectRef}
                                  value={selectedRefundMethod}
                                  onChange={(event) => setPreferredRefundMethods((cur) => ({
                                    ...cur,
                                    [row.orderId!]: event.target.value,
                                  }))}
                                >
                                  <option value="">{posText("เลือกช่องทางคืนเงินก่อน")}</option>
                                  {refundPaymentOptions.map((option) => (
                                    <option key={option.method} value={option.method}>
                                      {posPaymentMethodLabel(option.method, posText.language)} {" " + posText("· คืนได้อีก ฿")}{baht(option.available)}
                                    </option>
                                  ))}
                                </select>
                              )}
                            </label>
                            <div className="pos-ret-method-hint">
                              {posText("ระบบคืนได้ไม่เกินยอดที่รับผ่านช่องทางนั้น หากยอดคืนมากกว่า ระบบจะแบ่งส่วนที่เหลือไปยังช่องทางเดิมอื่นและแสดงให้ตรวจทุกรายการ") + " "}</div>
                          </div>
                        )}
                        {row.lines
                          .filter((line) => (line.refundablePackQty ?? 0) > 0 && line.orderItemId)
                          .map((line) => {
                            const selected = Number(returnDrafts[row.orderId!]?.[line.orderItemId!] ?? 0);
                            const maxQty = Number(line.refundablePackQty ?? 0);
                            return (
                              <div key={`${row.orderId}-${line.orderItemId}`} className="pos-ret-line">
                                <div className="pos-ret-line-info">
                                  <div className="pos-ret-line-name">{receiptVariantLabel(line)}</div>
                                  <div className="pos-ret-line-sub">
                                    SKU {line.sku} {" " + posText("· ขาย") + " "}{line.packQty} {line.unitName} {" " + posText("· คืนได้อีก") + " "}{maxQty} {" " + posText("/ คืนแล้ว") + " "}{line.returnedPackQty ?? 0}
                                  </div>
                                </div>
                                <div className="pos-ret-step">
                                  <button
                                    onClick={() => updateReturnDraft(row.orderId!, line.orderItemId!, selected - 1, maxQty)}
                                    aria-label={posText("ลดจำนวนคืน {v0} SKU {v1}", { v0: receiptVariantLabel(line), v1: line.sku })}
                                  >
                                    −
                                  </button>
                                  <span className="pos-ret-step-value">{selected}</span>
                                  <button
                                    onClick={() => updateReturnDraft(row.orderId!, line.orderItemId!, selected + 1, maxQty)}
                                    aria-label={posText("เพิ่มจำนวนคืน {v0} SKU {v1}", { v0: receiptVariantLabel(line), v1: line.sku })}
                                  >
                                    +
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        <div className="pos-ret-form-note">
                          {posText("ยอดคืนจริงจะคำนวณจากจำนวนที่เหลือใหม่ หากไม่ครบขั้นต่ำราคาส่ง/โปร ยอดคืนจะลดลงตามเงื่อนไขเดิมตอนขาย") + " "}</div>
                        {/* เหตุผล/หมายเหตุใช้ช่องเดียวกันทั้งคืนบางรายการและคืนทั้งบิล
                            (เป็น state ตัวเดียวกันมาแต่แรก — เดิมวาดซ้ำสองชุดโดยไม่จำเป็น) */}
                        <div className="pos-ret-form-actions">
                          <button
                            className="pos-ret-btn"
                            onClick={() => void partialReturnReceipt(row)}
                            disabled={busy || getPartialRefundPreview(row) <= 0 || needsRefundMethodChoice}
                          >
                            {posText("คืนบางรายการ") + " "}</button>
                          <button
                            className="pos-ret-btn pos-ret-btn--solid"
                            onClick={() => void returnReceipt(row)}
                            disabled={busy || needsRefundMethodChoice}
                          >
                            {posText("คืนทั้งบิล") + " "}</button>
                          <button
                            className="pos-ret-btn"
                            onClick={() => void startExchangeFromReceipt(row)}
                            disabled={busy || hasPendingOrderWrite || getPartialRefundPreview(row) <= 0 || needsRefundMethodChoice}
                          >
                            {posText("คืนที่เลือก + ทำบิลเปลี่ยน") + " "}</button>
                        </div>
                      </div>
                    )}

                    {historyOpen && (
                      <BillHistoryPanel
                        receipt={row}
                        onOpenReturnReceipt={(event) => openReturnEventReceipt(row, event)}
                      />
                    )}

                    {canVoid && voidTarget === row.orderId && (
                      <div className="pos-ret-void">
                        <div className="pos-ret-void-why">
                          <span style={{ display: "inline-flex", alignItems: "center" }}>
                            {posText("ยกเลิกบิลนี้") + " "}<PosHelp title={posText("ยกเลิกบิลไม่ใช่คืนสินค้า")}>
                              {posText("ใช้เมื่อบิลผิดและต้องย้อนทั้งรายการ โดยต้องเป็นบิลของกะที่ยังเปิดอยู่ การคืนสินค้าปกติควรใช้ปุ่มคืนบางรายการหรือคืนทั้งบิล") + " "}</PosHelp>
                          </span>{posText(": ของกลับเข้าสต็อก เงินคืนลูกค้า แต้มถูกดึงคืน และใบกำกับถูกยกเลิก (เลขใบยังอยู่ในลำดับ ไม่ได้ถูกลบ)") + " "}</div>
                        <input
                          ref={voidReasonRef}
                          value={voidReason}
                          onChange={(e) => setVoidReason(e.target.value)}
                          maxLength={200}
                          placeholder={posText("เหตุผล เช่น สแกนซ้ำ / กดผิดคน")}
                        />
                        <div className="pos-ret-void-row">
                          <select ref={voidApproverSelectRef} value={voidApproverId} onChange={(e) => setVoidApproverId(e.target.value)}
                                  style={{ minWidth: 170 }}>
                            <ApproverOptions session={session} permission="pos.void" excludeUserId={cashierId} placeholder={posText("— ผู้อนุมัติ —")} />
                          </select>
                          <input ref={voidApproverPinRef} type="password" inputMode="numeric" value={voidApproverPin}
                                 onChange={(e) => setVoidApproverPin(e.target.value.replace(/[^0-9]/g, ""))}
                                 placeholder={posText("PIN หัวหน้า")} style={{ width: 120 }} />
                          <button className="pos-ret-btn pos-ret-btn--danger"
                                  onClick={() => void doVoidSale(row.orderId!)} disabled={busy}>
                            {posText("ยืนยันยกเลิก") + " "}</button>
                        </div>
                      </div>
                    )}
                  </article>
                  );
                })}
              </div>
            )}
            {/* บิลนี้มีอยู่จริง แต่เป็นมัดจำ — แท็บคืนค้นเฉพาะบิลที่ปิดแล้วโดยตั้งใจ
                (ของที่ยังไม่ได้ส่งมอบจะคืนไม่ได้) แต่พนักงานที่ถือใบเสร็จมาย่อมมาที่นี่ก่อน
                คำตอบที่ถูกคือบอกว่ามันอยู่ไหน ไม่ใช่ "ไม่พบ" */}
            {recentReceipts.length === 0 && recentDepositMatches.length > 0 && (
              <div className="pos-ret-empty" style={{ textAlign: "left" }}>
                <b>{posText("บิลนี้เป็นมัดจำ — ของยังไม่ได้ส่งมอบ จึงยังคืนไม่ได้")}</b>
                <div style={{ marginTop: 6 }}>
                  {recentDepositMatches.map((deposit) => (
                    <div key={deposit.id} style={{ fontSize: 13, marginTop: 4 }}>
                      #{deposit.orderId.slice(0, 8).toUpperCase()}
                      {deposit.customerNote?.trim() || deposit.customerName?.trim()
                        ? ` · ${deposit.customerNote?.trim() || deposit.customerName?.trim()}`
                        : ""}
                      {" · "}{posText("จ่ายแล้ว ฿")}{baht(deposit.depositPaid)} {" " + posText("· ค้าง ฿")}{baht(deposit.balanceDue)}
                      {deposit.isOtherLocation ? posText(" · อยู่สาขา {v0}", { v0: deposit.locationName || posText("อื่น") }) : ""}
                    </div>
                  ))}
                </div>
                <button style={{ marginTop: 10 }}
                        onClick={() => {
                          setTab("deposits");
                          // พาคำค้นเดิมไปด้วย ไม่ให้พนักงานต้องพิมพ์ซ้ำที่แท็บใหม่
                          setDepositSearch(recentSalesQuery);
                          void refreshDeposits(recentSalesQuery);
                        }}>
                  {posText("ไปแท็บมัดจำ") + " "}</button>
              </div>
            )}
            {recentReceipts.length === 0 && recentDepositMatches.length === 0 && recentSalesQuery.trim().length > 0 && (
              <div className="pos-ret-empty">
                {posText("ไม่พบบิลที่ตรงกับคำค้นนี้ — ลองเลขบิล, barcode สินค้า, SKU, ชื่อสมาชิก, รหัสสมาชิก หรือเบอร์โทร") + " "}</div>
            )}
            {recentReceipts.length > 0 && visibleRecentReceipts.length === 0 && returnReceiptFilter === "pending" && recentSalesQuery.trim().length === 0 && (
              <div className="pos-ret-empty">
                {posText("ไม่มีบิลที่ค้างยืนยันอยู่ในรายการล่าสุดของเครื่องนี้") + " "}</div>
            )}
            {recentReceipts.length === 0 && recentSalesQuery.trim().length === 0 && (
              <div className="pos-ret-empty">
                {posText("ยังไม่มีบิลของเครื่องนี้ในกะนี้") + " "}</div>
            )}
          </div>
      </>)}
      {tab === "returns" && (<aside className="pos-returns-rail">
      <div className="pos-returns-pending">
        <div style={{
          border: shiftReturnSummary.pendingCount > 0 ? "1px solid var(--posx-warn-line, #ffd591)" : "1px solid var(--pos-line)",
          background: shiftReturnSummary.pendingCount > 0 ? "var(--posx-warn-bg, #fff7e6)" : "var(--posx-soft, #f8fafc)",
          borderRadius: 12,
          padding: 12,
        }}>
          <div style={{ display: "flex", gap: 10, alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
            <div>
              <div style={{ fontSize: 14, fontWeight: 700, color: "var(--posx-ink, #262626)" }}>{posText("งานที่ต้องทำตอนนี้")}</div>
              <div style={{ fontSize: 12, color: shiftReturnSummary.pendingCount > 0 ? "var(--posx-warn-text, #8a6100)" : "var(--pos-muted)" }}>
                {shiftReturnSummary.pendingCount > 0
                  ? posText("รอยืนยันคืนเงินจริง {v0} รายการ · ฿{v1}", { v0: shiftReturnSummary.pendingCount, v1: baht(shiftReturnSummary.pendingTotal) })
                  : posText("ไม่มีรายการคืนเงินจริงค้างยืนยัน")}
              </div>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                className={returnReceiptFilter === "pending" ? "pos-ret-btn pos-ret-btn--solid" : "pos-ret-btn"}
                onClick={() => {
                  setReturnReceiptFilter("pending");
                  setRecentOpen(true);
                }}
                disabled={shiftReturnSummary.pendingCount === 0}
              >
                {posText("ดูเฉพาะงานค้าง") + " "}</button>
              <button
                type="button"
                className={returnReceiptFilter === "all" ? "pos-ret-btn pos-ret-btn--solid" : "pos-ret-btn"}
                onClick={() => setReturnReceiptFilter("all")}
              >
                {posText("ดูทุกบิล") + " "}</button>
            </div>
          </div>
          {pendingRefundTasks.length > 0 ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 10 }}>
              {pendingRefundTasks.map(({ row, refund, refundSummary }) => (
                <div key={refund.id} className="pos-ret-pending-row" style={{
                  padding: 10,
                  borderRadius: 10,
                  background: "var(--posx-surface, #fff)",
                  border: "1px solid var(--posx-warn-line, #ffe7ba)",
                }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 13 }}>
                      {row.docNo ?? row.orderId ?? posText("บิล POS")} · {posPaymentMethodLabel(refund.method, posText.language)}
                    </div>
                    <div style={{ fontSize: 12, color: "var(--pos-muted)" }}>
                      {posText("คืนเมื่อ") + " "}{row.atIso ? new Date(row.atIso).toLocaleString(posText.locale) : row.at} {" " + posText("· ค้างยืนยัน ฿")}{baht(refund.amount)}
                      {refundSummary.remainingAfterRefund >= 0 ? posText(" · คงเหลือหลังคืน ฿{v0}", { v0: baht(refundSummary.remainingAfterRefund) }) : ""}
                    </div>
                  </div>
                  <div style={{ fontSize: 12, color: "var(--posx-warn-text, #8a6100)", fontWeight: 700 }}>
                    {posText("รอยืนยันคืนเงินจริง") + " "}</div>
                  <input
                    value={settlementRefs[refund.id] ?? ""}
                    onChange={(event) => setSettlementRefs((cur) => ({ ...cur, [refund.id]: event.target.value }))}
                    placeholder={posText("เลขอ้างอิงจากธนาคาร/เครื่องบัตร (บังคับ)")}
                    style={{ minWidth: 0 }}
                  />
                  <div className="pos-ret-pending-actions">
                    <button
                      type="button"
                      className="pos-ret-btn"
                      onClick={() => revealReceiptInReturnList(row)}
                    >
                      {posText("เปิดบิลนี้") + " "}</button>
                    <button
                      type="button"
                      className="pos-ret-btn pos-ret-btn--solid"
                      onClick={() => void completeRefundSettlement(row, refund)}
                      disabled={busy}
                    >
                      {posText("ยืนยันคืนแล้ว") + " "}</button>
                  </div>
                </div>
              ))}
            </div>
          ) : shiftReturnSummary.pendingCount > 0 ? (
            <div style={{ marginTop: 10, fontSize: 12, color: "var(--posx-warn-text, #8a6100)" }}>
              {posText("ยังไม่พบรายละเอียดครบทุกใบในรายการด้านล่าง ลองค้นเลขบิลหรือกดกลับมาที่แท็บนี้ใหม่เพื่อโหลดรายการล่าสุด") + " "}</div>
          ) : null}
          {missingPendingTaskCount > 0 && (
            <div style={{ marginTop: 10, fontSize: 12, color: "var(--posx-warn-text, #8a6100)" }}>
              {posText("ยังมีรายการค้างอีก") + " "}{missingPendingTaskCount} {" " + posText("รายการที่ยังไม่ได้โหลดขึ้นจอนี้") + " "}</div>
          )}
        </div>
      </div>
      <div className="pos-returns-side-actions">

        {/* คืนไม่มีใบเสร็จ (8.2) — ยุบไว้เสมอ เพราะทางปกติคือค้นบิลเดิมให้เจอ
            ทางนี้คือทางออกสุดท้ายเมื่อใบเสร็จหายจริง และเป็นช่องจ่ายเงินออกที่
            เสี่ยงที่สุด จึงไม่ควรอยู่ในระยะที่กดพลาดได้ */}
        <div className="pos-returns-rail-card">
          <h3>{posText("กรณีไม่มีใบเสร็จ")}</h3>
          <p>{posText("ค้นบิลไม่พบ ต้องให้หัวหน้าอนุมัติก่อนรับคืน")}</p>
          {!blindOpen ? (
            <button
              type="button"
              className="pos-btn-ghost"
              style={{ fontSize: 12 }}
              onClick={openBlindReturn}
            >
              {posText("เริ่มคืนไม่มีใบเสร็จ")}</button>
          ) : (
            <div className="pos-returns-blind-form" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ fontSize: 12, color: "var(--posx-warn-text, #8a6100)" }}>
                {posText("โหมดนี้ใช้เมื่อหาใบเสร็จไม่เจอจริง ๆ เท่านั้น · ยิงบาร์โค้ดสินค้าได้จากหน้านี้เลย ระบบจะใส่ของลงตะกร้าและพยายามค้นบิลที่เคยขายสินค้านี้ให้ด้านล่างพร้อมกัน · ถ้ายังหาใบเสร็จไม่ได้จึงค่อยให้หัวหน้าอนุมัติคืนตามราคาป้ายวันนี้ (")}{cart.length} {" " + posText("รายการในตะกร้า) · จ่ายเป็นเงินสดจากลิ้นชัก · ไม่มีใบกำกับต้นทางให้อ้าง จึงออกใบลดหนี้ไม่ได้") + " "}</div>
              <PosDismissibleAlert style={{ background: "var(--posx-warn-bg, #fff7e6)", border: "1px solid var(--posx-warn-line, #ffd591)", color: "var(--posx-warn-text, #874d00)", borderRadius: 10, padding: "10px 12px", fontSize: 13 }}>
                <div style={{ fontWeight: 700, marginBottom: 4 }}>{posText("ขั้นที่ 2 — ถ้ายังหาใบเสร็จไม่เจอจริง ค่อยกรอกส่วนนี้เพื่อคืนไม่มีใบเสร็จ")}</div>
                <div>{posText("ส่วนนี้ไม่ใช่ช่องค้นบิล ใช้กรอกเหตุผลและผู้อนุมัติก่อนกด “ยืนยันคืน + จ่ายเงินสด” เท่านั้น")}</div>
              </PosDismissibleAlert>
              <div style={{ fontSize: 12, color: "var(--posx-ink2, #555)", background: "var(--posx-soft, #fafafa)", border: "1px dashed var(--posx-line, #d9d9d9)", borderRadius: 8, padding: "8px 10px" }}>
                {posText("Scanner ตอนนี้ = รับของคืน · ถ้าต้องการหาใบเสร็จเดิม ให้ใช้ช่องค้นบิลด้านล่างได้ทั้งเลขใบเสร็จ, order id, barcode สินค้า, SKU, รหัสสมาชิก หรือเบอร์โทร") + " "}</div>
              <div style={{ fontSize: 12, fontWeight: 700, color: "var(--posx-warn-text, #8a6100)" }}>{posText("เหตุผลคืนไม่มีใบเสร็จ")}</div>
              <input
                ref={blindReasonRef}
                value={blindReason}
                onChange={(e) => setBlindReason(e.target.value)}
                maxLength={300}
                placeholder={posText("เหตุผล เช่น ใบเสร็จหาย ของอยู่ในสภาพเดิม ซื้อเมื่อวาน")}
                style={{ padding: 9, fontSize: 13 }}
              />
              <div style={{ fontSize: 12, fontWeight: 700, color: "var(--posx-warn-text, #8a6100)" }}>{posText("ผู้อนุมัติคืนไม่มีใบเสร็จ")}</div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <select
                  ref={blindApproverSelectRef}
                  value={blindApproverId}
                  onChange={(e) => setBlindApproverId(e.target.value)}
                  style={{ padding: 9, fontSize: 13, minWidth: 170 }}
                >
                  <ApproverOptions session={session} permission="pos.return.noreceipt" excludeUserId={cashierId} placeholder={posText("— ผู้อนุมัติ —")} />
                </select>
                <input
                  ref={blindApproverPinRef}
                  type="password"
                  inputMode="numeric"
                  value={blindApproverPin}
                  onChange={(e) => setBlindApproverPin(e.target.value.replace(/[^0-9]/g, ""))}
                  placeholder={posText("PIN หัวหน้า")}
                  style={{ padding: 9, fontSize: 13, width: 120 }}
                />
                <button onClick={() => void doBlindReturn()} disabled={busy || cart.length === 0}
                        style={{ padding: "9px 16px", fontSize: 13 }}>
                  {posText("ยืนยันคืน + จ่ายเงินสด") + " "}</button>
                <button type="button" className="pos-btn-ghost" onClick={closeBlindReturn}>
                  {posText("ยกเลิก") + " "}</button>
              </div>
            </div>
          )}
        </div>

        <div className="pos-returns-rail-card">
          <button type="button" className="pos-returns-approver-toggle" onClick={() => setReturnPanelOpen((v) => !v)}>
            <span>{posText("ผู้อนุมัติ")}</span><span aria-hidden="true">{returnPanelOpen ? "▾" : "▸"}</span>
          </button>
          {approvalUserId && approvalPin && !returnPanelOpen && (
            <span className="pos-returns-approved">{posText("ตั้งผู้อนุมัติไว้แล้ว")}</span>
          )}
        {returnPanelOpen && (
          <div className="pos-returns-approver-form">
            <span style={{ color: "var(--posx-muted, #666)" }}>{posText("ผู้อนุมัติ (ใช้เมื่อระบบร้องขอ):")}</span>
            <select
              ref={approvalUserSelectRef}
              value={approvalUserId}
              onChange={(e) => setApprovalUserId(e.target.value)}
              style={{ padding: 8, fontSize: 13, minWidth: 160 }}
            >
              {/* คืนตั้งแต่ ฿500 ต้องให้ผู้มีสิทธิ์ `payment.refund` อนุมัติ (approvalRuleForRefundAmount)
                  ไม่ใช่คนที่ "รับคืน" ได้เฉย ๆ — เดิม dropdown นี้ยื่นพนักงานขายทุกคนให้เลือก */}
              <ApproverOptions session={session} permission="payment.refund" placeholder={posText("เลือกผู้อนุมัติ")} />
            </select>
            <input
              ref={approvalPinRef}
              type="password"
              inputMode="numeric"
              value={approvalPin}
              onChange={(e) => setApprovalPin(e.target.value)}
              placeholder={posText("PIN ผู้อนุมัติ")}
              style={{ padding: 8, fontSize: 13, width: 130 }}
            />
            <span style={{ fontSize: 12, color: "var(--posx-muted, #888)" }}>
              {posText("คืนตั้งแต่ ฿500 ขึ้นไปเริ่มมี approval flow · ตั้งแต่ ฿2,000 ถือเป็น high-value return") + " "}</span>
          </div>
        )}
        </div>
      </div>
      </aside>)}

      {/* โต๊ะ/เวลาเล่น — ร้านบอร์ดเกมคาเฟ่เท่านั้น · ปิดเวลาแล้วบิลมารวมที่แท็บขายใบเดียว */}
      {tab === "boardgame" && (
        <BoardGamePanel
          token={token ?? ""}
          cashierUserId={cashierId}
          pin={pin}
          onCheckout={(billingGroupId) => {
            if (embedded && onBoardGameCheckout) {
              void onBoardGameCheckout(billingGroupId);
              return;
            }
            setBoardGameCheckoutId(billingGroupId);
            switchTab("sell");
          }}
          onServiceCallsChange={onServiceCallsChange}
        />
      )}

      {tab === "incoming" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <RestaurantRequestQueue pos={{token:token ?? '',cashierUserId:cashierId,cashierPin:pin}} />
          <div className="pos-card" style={{ padding: 16 }}>
            <div className="pos-shift-head">
              <div>
                <div className="pos-block-title">{posText("ออร์เดอร์เดลิเวอรี / รับเอง")}</div>
                <div className="pos-block-hint">{posText("จ่ายแล้วแต่ยังไม่เข้าครัวจนกด “รับออร์เดอร์” ที่สาขานี้")}</div>
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button type="button" className="pos-ret-btn" disabled={incomingLoading}
                  onClick={() => void refreshIncomingOrders()}>{posText("โหลดใหม่")}</button>
                <button type="button" className={restaurantOrdersPaused ? "pos-ret-btn pos-ret-btn--solid" : "pos-ret-btn"}
                  disabled={incomingActionsDisabled} onClick={() => void mutateIncomingOrder({ action: "pause", paused: !restaurantOrdersPaused })}>
                  {restaurantOrdersPaused ? posText("เปิดรับออร์เดอร์") : posText("หยุดรับชั่วคราว")}
                </button>
                <button type="button" className={deliveryPlatformsPaused ? "pos-ret-btn pos-ret-btn--solid" : "pos-ret-btn"}
                  disabled={incomingActionsDisabled || deliveryPauseControlledElsewhere}
                  title={deliveryPauseControlledElsewhere ? posText("สถานะนี้ถูกควบคุมจากส่วนกลาง ต้องเปิดจากหน้าจัดการ Delivery platforms") : undefined}
                  onClick={() => {
                    const reason = window.prompt(posText("เหตุผลที่เปิด/หยุดรับออเดอร์ delivery platforms"), posText("ภาระงานหน้าร้าน"))?.trim();
                    if (!reason) return;
                    void mutateIncomingOrder({
                      action: "delivery_pause",
                      paused: !deliveryPlatformsPaused,
                      reason,
                      idempotencyKey: crypto.randomUUID(),
                    });
                  }}>
                  {deliveryPauseControlledElsewhere
                    ? posText("Delivery platforms หยุดจากส่วนกลาง")
                    : deliveryPlatformsPaused ? posText("เปิด Delivery platforms") : posText("หยุด Delivery platforms")}
                </button>
              </div>
            </div>
            <div className="pos-block-hint" style={{ marginTop: 8 }}>
              {posText("สถานะ Delivery platforms:") + " "}{incomingFeedHealth.status === "STALE" ? posText("ตรวจสอบไม่ได้ — ข้อมูลเดิมอาจไม่ล่าสุด")
                : incomingFeedHealth.status === "CHECKING" ? posText("กำลังตรวจสอบ…")
                  : deliveryIntakeState === "PAUSED" ? posText("หยุดรับ")
                    : deliveryIntakeState === "PARTIAL" ? posText("หยุดรับบาง provider") : posText("กำลังรับออร์เดอร์")}
            </div>
            {incomingFeedHealth.status === "STALE" ? (
              <div className="pos-block-hint" role="status" style={{ marginTop: 8, color: "var(--posx-danger-text, #b42318)" }}>
                {incomingFeedHealth.error} {" " + posText("· ปิดการเปลี่ยนสถานะชั่วคราวจนกว่าจะโหลดข้อมูลล่าสุดสำเร็จ") + " "}</div>
            ) : null}
            {deliveryPauseNeedsManualAction ? (
              <div className="pos-block-hint" style={{ marginTop: 8, color: "var(--posx-warn-text, #b54708)" }}>
                {posText("สถานะบาง provider ยังไม่ยืนยันหรือซิงก์ไม่สำเร็จ — ตรวจและทำรายการบน provider tablet ด้วย") + " "}</div>
            ) : null}
          </div>
          {incomingOrders.length === 0 ? (
            <div className="pos-card" style={{ padding: 24, textAlign: "center" }}>
              {incomingLoading ? posText("กำลังโหลด…")
                : incomingFeedHealth.status === "STALE"
                  ? posText("ยังยืนยันรายการล่าสุดไม่ได้ — กด “โหลดใหม่” เพื่อเชื่อมต่ออีกครั้ง")
                  : incomingFeedHealth.status === "CHECKING"
                    ? posText("กำลังตรวจสอบรายการล่าสุด…")
                    : posText("ยังไม่มีออร์เดอร์เข้าของสาขานี้")}
            </div>
          ) : incomingOrders.map((order) => {
            const operationalState = incomingOrderOperationalState(order);
            const problemReason = incomingOrderProblemReason(order);
            const problemText = problemReason === "PROVIDER_TERMINAL"
              ? posText("provider เปลี่ยนเป็น {v0} — ตรวจการยกเลิกและยอดคืนเงิน", { v0: order.providerStatus })
              : problemReason === "ACCEPTANCE_EXPIRED"
                ? posText("เลยเวลารับออร์เดอร์แล้ว — ห้ามกดรับย้อนหลัง ตรวจการยกเลิกและยอดคืนเงิน")
                : problemReason === "COMMAND_FAILED"
                  ? posText("คำสั่งไป provider ไม่สำเร็จ — ตรวจ provider tablet ก่อนดำเนินการต่อ")
                  : problemReason === "INCONSISTENT_READY"
                    ? posText("สถานะพร้อมส่งมอบไม่ตรงกับสถานะรับออร์เดอร์ — ตรวจสอบก่อนส่งมอบ")
                    : posText("สถานะเดลิเวอรีต้องตรวจสอบก่อนดำเนินการต่อ");
            return <div key={order.id} className="pos-card" style={{ padding: 16 }}>
              <div className="pos-shift-head">
                <div>
                  <div className="pos-block-title">
                    {order.providerDisplayNumber ? `${order.provider} #${order.providerDisplayNumber}` : `#${order.id.slice(0, 8)}`}
                    {" · "}{order.fulfillmentType === "PICKUP" ? posText("ลูกค้ารับเอง") : posText("จัดส่ง")}
                  </div>
                  <div className="pos-block-hint">
                    {order.channel} · {order.promisedAt ? posText("สัญญา {v0}", { v0: new Date(order.promisedAt).toLocaleString(posText.locale) }) : posText("ยังไม่ระบุเวลาสัญญา")}
                    {order.providerStatus ? ` · provider ${order.providerStatus}` : ""}
                    {order.deliveryStatus ? ` · local ${order.deliveryStatus}` : ""}
                    {order.providerCommandStatus ? ` · command ${order.providerCommandStatus}` : ""}
                  </div>
                  {order.acceptanceDeadlineAt ? (
                    <div className="pos-block-hint" style={{ color: new Date(order.acceptanceDeadlineAt).getTime() <= Date.now() ? "var(--posx-danger-text, #b42318)" : undefined }}>
                      {posText("รับภายใน") + " "}{new Date(order.acceptanceDeadlineAt).toLocaleTimeString(posText.locale, { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
                    </div>
                  ) : null}
                  {order.providerCommandError ? <div className="pos-block-hint" style={{ color: "var(--posx-danger-text, #b42318)" }}>{order.providerCommandError}</div> : null}
                  {order.providerCommandStatus === "MANUAL_ACTION_REQUIRED" ? (
                    <div className="pos-block-hint" style={{ color: "var(--posx-warn-text, #b54708)" }}>
                      {posText("สถานะฝั่ง provider ยังไม่ยืนยัน — ทำรายการเดียวกันบน provider tablet และตรวจเลขออร์เดอร์ให้ตรงกัน") + " "}</div>
                  ) : null}
                </div>
                <strong>฿{baht(order.amountDue)}</strong>
              </div>
              <ul style={{ margin: "12px 0", paddingLeft: 22 }}>
                {order.items.map((item) => <li key={item.orderItemId} style={{ marginBottom: 6 }}>
                  {item.name || item.sku} · {item.size} × {item.qty}{item.unitName ? ` ${item.unitName}` : ""}
                  {item.modifierCodes?.length ? ` (${item.modifierCodes.join(", ")})` : ""}
                  {operationalState !== "PROBLEM" ? (
                    <button type="button" className="pos-ret-btn" style={{ marginLeft: 8 }} disabled={incomingActionsDisabled}
                      onClick={() => void cancelIncomingLine(order, item)}>{posText("ตัดรายการ / คืนส่วนต่าง")}</button>
                  ) : null}
                </li>)}
              </ul>
              {operationalState === "PROBLEM" ? (
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  <span className="pos-chip pos-chip--warn">{posText("ต้องตรวจสอบก่อนดำเนินการต่อ")}</span>
                  <span className="pos-block-hint">{problemText}</span>
                  {order.items.length > 0 ? (
                    <button type="button" className="pos-ret-btn" disabled={incomingActionsDisabled}
                      onClick={() => void rejectIncomingOrder(order)}>{posText("ยกเลิกยอดคงเหลือ / เปิดคืนเงิน")}</button>
                  ) : null}
                </div>
              ) : operationalState === "ACCEPT" ? (
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button type="button" className="pos-ret-btn pos-ret-btn--solid" disabled={incomingActionsDisabled}
                    onClick={() => void mutateIncomingOrder({ action: "accept", orderId: order.id, idempotencyKey: crypto.randomUUID() })}>{posText("รับออร์เดอร์และส่งเข้าครัว")}</button>
                  <button type="button" className="pos-ret-btn" disabled={incomingActionsDisabled}
                    onClick={() => void rejectIncomingOrder(order)}>{posText("ปฏิเสธทั้งออร์เดอร์")}</button>
                </div>
              ) : (
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  <span className="pos-chip pos-chip--ok">{posText("รับแล้ว ·") + " "}{operationalState === "HANDOFF" ? posText("พร้อมส่งมอบ") : posText("กำลังทำ")}</span>
                  {order.provider && operationalState === "PREPARING" && ["ACCEPTED", "PREPARING"].includes(order.deliveryStatus ?? "") ? (
                    <button type="button" className="pos-ret-btn" disabled={incomingActionsDisabled}
                      onClick={() => void markIncomingDeliveryReady(order)}>{posText("อาหารพร้อมแล้ว")}</button>
                  ) : null}
                  {order.provider && operationalState === "HANDOFF" ? (
                    <button type="button" className="pos-ret-btn pos-ret-btn--solid" disabled={incomingActionsDisabled}
                      onClick={() => void handoffIncomingDelivery(order)}>{posText("ส่งมอบให้ไรเดอร์")}</button>
                  ) : null}
                </div>
              )}
            </div>;
          })}
          <div className="pos-card" style={{ padding: 16 }}>
            <div className="pos-block-title">{posText("คิวคืนเงินเดลิเวอรี")}</div>
            <div className="pos-block-hint">{posText("ช่องทางร้านโอนเองต้องมีเลขอ้างอิง · PLATFORM_SETTLEMENT รอหลักฐานจาก provider เท่านั้น")}</div>
            {incomingRefunds.length === 0 ? <div style={{ marginTop: 12 }}>{posText("ไม่มีรายการค้าง")}</div> : (
              <ul style={{ paddingLeft: 22 }}>
                {incomingRefunds.map((refund) => <li key={refund.id} style={{ marginTop: 10 }}>
                  ฿{baht(refund.amount)} · {refund.channel}/{refund.customerRef || posText("ไม่ระบุลูกค้า")}
                  {posText("· โดย") + " "}{refund.cancelledBy || posText("ไม่ระบุ")} {" " + posText("· ค้าง") + " "}{Math.max(0, Math.floor((Date.now() - new Date(refund.createdAt).getTime()) / 3600000))} {" " + posText("ชม.") + " "}{refund.method === "PLATFORM_SETTLEMENT" ? (
                    <span className="pos-chip" style={{ marginLeft: 8 }}>{posText("รอ provider settlement")}</span>
                  ) : (
                    <button type="button" className="pos-ret-btn" style={{ marginLeft: 8 }} disabled={incomingActionsDisabled}
                      onClick={() => void settleIncomingRefund(refund)}>{posText("ปิดด้วยเลขโอน")}</button>
                  )}
                </li>)}
              </ul>
            )}
          </div>
        </div>
      )}

      {tab === "stock" && (
        <div className="pos-stock-page">
          <div className="pos-shift-head pos-stock-heading">
            <div>
              <div className="pos-block-title" style={{ marginBottom: 2, display: "flex", alignItems: "center" }}>
                {posText("รับสินค้าจากใบสั่งซื้อ") + " "}<PosHelp title={posText("การรับสินค้าเข้า")}>
                  {posText("รายการที่สแกนยังเป็นร่างจนกดยืนยัน เมื่อยืนยันแล้วสต็อกของสาขานี้จะเพิ่มจริงและย้อนกลับจากหน้า POS ไม่ได้") + " "}</PosHelp>
              </div>
              <div className="pos-block-hint">
                {posText("รับเข้าที่สาขา") + " "}{session?.location?.name ?? posText("ของเครื่องนี้")} {" " + posText("· สแกนเป็นรายการร่างก่อน ยืนยันครั้งเดียวจึงขยับสต็อก") + " "}</div>
            </div>
            {stockOrder && (
              <span className="pos-chip pos-chip--personal">
                PO {stockOrder.id.slice(0, 8)} · {stockOrder.status === "OPEN" ? posText("รอรับของ") : stockOrder.status === "PARTIAL" ? posText("รับบางส่วน") : stockOrder.status}
              </span>
            )}
          </div>

          <div className="pos-stock-setup">
            <label className="pos-stock-field">
              <span className="pos-stock-step">{posText("1 · ผู้รับสินค้า")}</span>
              <select
              value={stockReceiverId}
              disabled={stockReceiving || stockReceiveUncertain}
              onChange={(event) => {
                stockReadVersion.current++;
                setStockLoading(false);
                setStockReceiverId(event.target.value);
                setStockReceiverPin("");
                setReceivableOrders([]);
                setStockOrder(null);
                replaceStockDraft({});
                stockReceiveRequestRef.current = null;
              }}
            >
              <option value="">{posText("— ผู้รับสินค้า —")}</option>
              {(session?.purchaseReceivers ?? []).map((receiver) => (
                <option key={receiver.id} value={receiver.id} disabled={!receiver.hasPin}>
                  {receiver.name || receiver.email} · {receiver.role ?? posText("ไม่ระบุ role")}
                  {receiver.hasPin ? "" : posText(" — ยังไม่ตั้ง PIN")}
                </option>
              ))}
              </select>
            </label>
            <label className="pos-stock-field">
              <span>{posText("PIN ผู้รับสินค้า")}</span>
              <input
              type="password"
              inputMode="numeric"
              value={stockReceiverPin}
              disabled={stockReceiving}
              onChange={(event) => setStockReceiverPin(event.target.value.replace(/[^0-9]/g, ""))}
              placeholder={posText("PIN ผู้รับสินค้า")}
            />
            </label>
            <label className="pos-stock-field">
              <span className="pos-stock-step">{posText("2 · ใบสั่งซื้อที่รับของ")}</span>
              <select
                value={stockOrder?.id ?? ""}
                onChange={(event) => void loadStockOrder(event.target.value)}
                disabled={stockLoading || stockReceiving || stockReceiveUncertain || receivableOrders.length === 0}
              >
                <option value="">{posText("— เลือก PO —")}</option>
                {receivableOrders.map((order) => (
                  <option key={order.id} value={order.id}>
                    {order.id.slice(0, 8)} · {order.supplier?.name ?? posText("ไม่ระบุ supplier")} {" " + posText("· ค้าง") + " "}{order.qtyOrdered - order.qtyReceived}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={async () => {
                if (await loadReceivableOrders(stockOrder?.id)) setNotice({ type: "ok", text: posText("โหลดใบสั่งซื้อล่าสุดแล้ว") });
              }}
              disabled={stockLoading || stockReceiving || stockReceiveUncertain || !stockReceiverId || !stockReceiverPin}
              className="pos-stock-load"
            >
              {stockLoading ? posText("กำลังโหลด…") : posText("โหลด PO ค้างรับ")}
            </button>
          </div>
          {(!stockReceiverId || !stockReceiverPin) && (
            <PosDismissibleAlert className="pos-note pos-stock-setup-hint">{posText("เลือกผู้รับสินค้าและใส่ PIN — ระบบตรวจสิทธิ์รับสินค้าทุกครั้ง")}</PosDismissibleAlert>
          )}

          {!stockLoading && receivableOrders.length === 0 && stockReceiverId && stockReceiverPin && (
            <div className="pos-block-hint">
              {posText("กด “โหลด PO ค้างรับ” — ถ้าไม่พบ แปลว่าไม่มีใบสั่งซื้อที่รอรับของหรือรับไปบางส่วน") + " "}</div>
          )}

          <div className="pos-stock-work-grid">
            <section className="pos-stock-panel pos-stock-list-panel">
              <div className="pos-stock-panel-head">
                <div>
                  <div className="pos-stock-step">{posText("3 · สแกนและตรวจจำนวน")}</div>
                  <div className="pos-block-title">{posText("สินค้าในใบสั่งซื้อ")}</div>
                </div>
                {stockOrder && <span className="pos-chip pos-chip--personal">{stockOrder.items.length} {posText("รายการ")}</span>}
              </div>
          <div className="pos-scan">
            <ScanBarcodeIcon />
            <input
              ref={stockScanRef}
              value={stockScanCode}
              disabled={!stockOrder || stockReceiving || stockReceiveUncertain || stockLoading || stockReadFailed}
              onChange={(event) => setStockScanCode(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  enqueueScan(stockScanCode, "manual");
                  setStockScanCode("");
                }
              }}
              placeholder={stockOrder ? posText("ยิงบาร์โค้ดสินค้าใน PO แล้วกด Enter") : posText("เลือก PO ก่อนยิงสินค้า")}
            />
          </div>

          {stockOrder ? (
              <>
                <div className="pos-stock-po-meta">
                  <strong>PO {stockOrder.id.slice(0, 8)} · {stockOrder.supplier?.name ?? posText("ไม่ระบุ supplier")}</strong>
                  <span style={{ color: "var(--pos-muted)" }}>{posText("สถานะ") + " "}{stockOrder.status === "OPEN" ? posText("รอรับของ") : stockOrder.status === "PARTIAL" ? posText("รับบางส่วน") : stockOrder.status}</span>
                </div>
                {stockOrder.note && <div style={{ fontSize: 12, color: "var(--pos-muted)" }}>{posText("หมายเหตุ:") + " "}{stockOrder.note}</div>}
                <div className="pos-stock-lines">
                  {stockOrder.items.map((line) => {
                    const key = stockLineKey(line.sku, line.size);
                    const draft = stockDraft[key] ?? { qty: 0, lotNo: "", expiryDate: "" };
                    const remaining = Math.max(0, line.qtyOrdered - line.qtyReceived);
                    return (
                      <div key={key} className="pos-stock-line">
                        <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) auto", gap: 10, alignItems: "center" }}>
                          <div style={{ minWidth: 0 }}>
                            <strong style={{ fontSize: 13 }}>{line.sku} · {line.size}</strong>
                            <div style={{ fontSize: 11, color: "var(--pos-muted)" }}>
                              {posText("สั่ง") + " "}{line.qtyOrdered} {" " + posText("· รับแล้ว") + " "}{line.qtyReceived} {" " + posText("· เหลือ") + " "}{remaining}
                            </div>
                          </div>
                          <fieldset className="pos-qty" disabled={stockReceiving || stockReceiveUncertain || stockLoading || stockReadFailed} style={{ border: 0, padding: 0, margin: 0 }}>
                            <button type="button" onClick={() => updateStockDraft(line, { qty: draft.qty - 1 })} disabled={draft.qty <= 0}>−</button>
                            <input
                              type="number"
                              min={0}
                              max={remaining}
                              value={draft.qty}
                              onChange={(event) => updateStockDraft(line, { qty: Number(event.target.value) || 0 })}
                              aria-label={posText("จำนวนรับ {v0} {v1}", { v0: line.sku, v1: line.size })}
                              style={{ width: 62, textAlign: "center", padding: 7 }}
                            />
                            <button type="button" onClick={() => updateStockDraft(line, { qty: draft.qty + 1 })} disabled={draft.qty >= remaining}>+</button>
                          </fieldset>
                        </div>
                        {draft.qty > 0 && (
                          <div className="pos-stock-lot-fields">
                            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11, color: "var(--pos-muted)" }}>
                              {posText("เลขล็อตตามฉลาก (สินค้าที่ติดตามล็อตต้องกรอก)") + " "}<input
                                value={draft.lotNo}
                                disabled={stockReceiving || stockReceiveUncertain || stockLoading || stockReadFailed}
                                maxLength={100}
                                onChange={(event) => updateStockDraft(line, { lotNo: event.target.value })}
                                placeholder={posText("เช่น LOT-240830")}
                                style={{ padding: 8, fontSize: 12 }}
                              />
                            </label>
                            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11, color: "var(--pos-muted)" }}>
                              <span style={{ display: "inline-flex", alignItems: "center" }}>
                                {posText("วันหมดอายุ") + " "}<PosHelp title={posText("วันหมดอายุและ FEFO")}>
                                  {posText("ระบบใช้วันหมดอายุเลือกล็อตที่ควรขายก่อน หากสินค้ามีวันหมดอายุควรกรอกให้ตรงฉลากทุกครั้ง") + " "}</PosHelp>
                              </span>
                              <input
                                type="date"
                                value={draft.expiryDate}
                                disabled={stockReceiving || stockReceiveUncertain || stockLoading || stockReadFailed}
                                onChange={(event) => updateStockDraft(line, { expiryDate: event.target.value })}
                                aria-label={posText("วันหมดอายุ {v0} {v1}", { v0: line.sku, v1: line.size })}
                                style={{ padding: 8, fontSize: 12 }}
                              />
                            </label>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
          ) : (
            <div className="pos-stock-empty">{posText("เลือก PO ก่อนยิงสินค้า")}</div>
          )}
            </section>
            <aside className="pos-stock-panel pos-stock-summary">
              <div className="pos-stock-step">{posText("4 · ตรวจและยืนยัน")}</div>
              <div className="pos-block-title">{posText("สรุปรับเข้าครั้งนี้")}</div>
              <div className="pos-stock-summary-row">
                <span>{posText("รับเข้าที่สาขา")}</span>
                <strong>{session?.location?.name ?? posText("ของเครื่องนี้")}</strong>
              </div>
              <div className="pos-stock-summary-row">
                <span>{posText("ใบสั่งซื้อที่รับของ")}</span>
                <strong>{stockOrder ? `PO ${stockOrder.id.slice(0, 8)}` : "—"}</strong>
              </div>
              <div className="pos-stock-summary-row">
                <span>{posText("จำนวนรับ")}</span>
                <strong className="pos-num">{stockDraftUnits} {posText("หน่วย")}</strong>
              </div>
              <div className="pos-stock-confirm-note">
                {posText("รายการที่สแกนยังเป็นร่างจนกดยืนยัน เมื่อยืนยันแล้วสต็อกของสาขานี้จะเพิ่มจริงและย้อนกลับจากหน้า POS ไม่ได้")}
              </div>
              <button
                type="button"
                className="pos-stock-confirm"
                disabled={stockDraftUnits === 0 || stockReceiving || stockLoading || stockReadFailed || !stockReceiverId || !stockReceiverPin}
                onClick={() => {
                  if (window.confirm(posText("ยืนยันรับสินค้า {v0} หน่วยเข้าสต็อกสาขานี้? รายการนี้ขยับสต็อกจริงและย้อนกลับจากหน้านี้ไม่ได้", { v0: stockDraftUnits }))) {
                    void submitStockReceive();
                  }
                }}
              >
                {stockReceiving ? posText("กำลังบันทึก…") : stockReceiveUncertain ? posText("ตรวจรายการเดิมอีกครั้ง") : posText("ยืนยันรับเข้า {v0} หน่วย", { v0: stockDraftUnits })}
              </button>
            </aside>
          </div>
        </div>
      )}

      {tab === "deposits" && (
        <div className="pos-deposit-page">
          <div className="pos-shift-head pos-deposit-heading">
            <div>
              <div className="pos-block-title" style={{ marginBottom: 2, display: "flex", alignItems: "center" }}>
                {posText("มัดจำ / ยอดค้างรับ") + " "}<PosHelp title={posText("วงจรบิลมัดจำ")}>
                  {posText("รับมัดจำแล้วสินค้ายังอยู่กับร้านแต่ถูกจองไว้ เมื่อลูกค้าจ่ายยอดคงเหลือ ระบบจึงตัดสต็อกและส่งมอบสินค้า") + " "}</PosHelp>
              </div>
              <div className="pos-block-hint">{posText("แสดงเฉพาะบิลที่จองสินค้าของสาขาเครื่องนี้")}</div>
            </div>
            <button onClick={() => void refreshDeposits()} style={{ padding: "7px 12px" }}>{posText("โหลดใหม่")}</button>
          </div>

          <div className="pos-deposit-work-grid">
            <section className="pos-deposit-panel pos-deposit-cart">
              <div className="pos-block-title">{posText("ลูกค้าหน้าร้าน:")}</div>
              <div className="pos-deposit-intro">
                {posText("ใส่สินค้าในตะกร้าตามปกติ ใส่ยอดมัดจำในช่องนี้ แล้วกดสร้างบิล ระบบจะสร้าง Order ID, คำนวณราคาล่าสุด และจองสต็อกให้อัตโนมัติ") + " "}{/* ช่องยอดอยู่ในกล่องนี้ ไม่ใช่กลุ่ม "บิลที่ต้องการทำรายการ" ข้างล่าง —
                  ช่องนั้นเป็นของบิลที่มีอยู่แล้ว และการเลือกบิลจะเขียนทับค่าในช่องนั้น
                  แคชเชียร์ที่พิมพ์ยอดของตะกร้าลงไปจึงเสียยอดทิ้งโดยไม่มีอะไรเตือน */}
              </div>
              <div className="pos-deposit-cart-fields">
                <label style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                  <span style={{ fontSize: 12, color: "var(--pos-muted)" }}>{posText("ยอดมัดจำที่รับ")}</span>
                  <input
                    className="pos-num"
                    inputMode="decimal"
                    value={cartDepositAmount}
                    onChange={(e) => setCartDepositAmount(e.target.value.replace(/[^0-9.]/g, ""))}
                    placeholder="0.00"
                    style={{ textAlign: "right" }}
                  />
                </label>
                <label style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                  <span style={{ fontSize: 12, color: "var(--pos-muted)" }}>{posText("วิธีรับเงิน")}</span>
                  <select value={cartDepositMethod} onChange={(e) => setCartDepositMethod(e.target.value)}>
                    <option value="CASH">{posText("เงินสด")}</option>
                    <option value="QR">QR</option>
                    <option value="CARD">{posText("บัตร")}</option>
                    <option value="BANK_TRANSFER">{posText("โอนเงิน")}</option>
                    <option value="WALLET">Wallet</option>
                  </select>
                </label>
                {/* ชื่อ/โน้ต คือสิ่งเดียวที่ทำให้แถวในรายการค้างชี้ตัวได้ — ไม่กรอกแล้วแถวนั้น
                    เหลือแค่ UUID 8 ตัว · ไม่บังคับ เพราะบิลที่ลูกค้ายืนรออยู่ต้องจบได้ */}
                <label style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                  <span style={{ fontSize: 12, color: "var(--pos-muted)" }}>{posText("ชื่อลูกค้า / โน้ต")}</span>
                  <input
                    value={cartDepositNote}
                    onChange={(e) => setCartDepositNote(e.target.value.slice(0, 200))}
                    placeholder={posText("เช่น คุณสมชาย 081-234-5678")}
                  />
                </label>
                <label style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                  <span style={{ fontSize: 12, color: "var(--pos-muted)", display: "inline-flex", alignItems: "center" }}>
                    {posText("วันรับของ") + " "}<PosHelp title={posText("วันรับของ")}>
                      {posText("ใช้ติดตามรายการที่เลยกำหนดและช่วยตัดสินใจว่าจะติดต่อลูกค้า คืนมัดจำ หรือยึดมัดจำ ไม่ได้ปิดบิลอัตโนมัติ") + " "}</PosHelp>
                  </span>
                  <input type="date" value={cartDepositDueAt}
                         onChange={(e) => setCartDepositDueAt(e.target.value)} />
                </label>
                <button
                  className="pos-shift-btn-primary"
                  disabled={busy || (!hasPendingDepositSale && cartDepositBlockedReason !== null)}
                  onClick={() => void createDepositFromCart()}
                >
                  {busy
                    ? posText("กำลังบันทึก…")
                    : hasPendingDepositSale
                      ? posText("ตรวจรายการมัดจำเดิม")
                      : cartDepositBlockedReason ?? posText("สร้างบิล + รับมัดจำ ({v0} รายการ)", { v0: cart.length })}
                </button>
              </div>
              {cart.length > 0 && (
                <div className="pos-block-hint" style={{ marginTop: 6 }}>
                  {posText("ยอดบิล ฿")}{baht(amountDue)} {" " + posText("— มัดจำต้องน้อยกว่านี้ ส่วนที่เหลือเก็บตอนลูกค้ามารับของ") + " "}</div>
              )}
            </section>
            <section className="pos-deposit-panel pos-deposit-existing">
            <div className="pos-block-title">{posText("บิลที่มีอยู่แล้ว")}</div>
            <label style={{ display: "flex", flexDirection: "column", gap: 5 }}>
              <span style={{ fontSize: 12, color: "var(--pos-muted)", display: "inline-flex", alignItems: "center" }}>
                {posText("เลือกบิล") + " "}<PosHelp title={posText("บิลที่มีอยู่แล้ว")}>
                  {posText("ใช้กับออเดอร์ PENDING จาก Inbox หรือ Customer 360; บิลที่ยังไม่เคยรับเงินใช้รับมัดจำครั้งแรก ส่วนบิลมัดจำที่เปิดอยู่ใช้รับเพิ่มหรือรับยอดคงเหลือ") + " "}</PosHelp>
              </span>
              <select value={depositOrderId} onChange={(event) => {
                const orderId = event.target.value;
                const openDeposit = deposits.find((deposit) => deposit.orderId === orderId);
                setDepositOrderId(orderId);
                setDepositAmount(openDeposit ? String(openDeposit.balanceDue) : "");
              }}>
                <option value="">{posText("— เลือกบิลในระบบ —")}</option>
                {depositCandidateOrders.length > 0 && (
                  <optgroup label={posText("บิล PENDING ที่รับมัดจำครั้งแรกได้")}>
                    {depositCandidateOrders.map((order) => (
                      <option key={order.orderId} value={order.orderId}>
                        #{order.orderId.slice(0, 8).toUpperCase()} · {order.channel.toUpperCase()} · {order.itemCount} {" " + posText("ชิ้น · ฿")}{baht(order.totalAmount)}
                      </option>
                    ))}
                  </optgroup>
                )}
                {deposits.length > 0 && (
                  <optgroup label={posText("รายการมัดจำที่เปิดอยู่")}>
                    {deposits.map((deposit) => (
                      <option key={deposit.orderId} value={deposit.orderId}>
                        {deposit.customerNote?.trim()
                          || deposit.customerName?.trim()
                          || `#${deposit.orderId.slice(0, 8).toUpperCase()}`}
                        {deposit.itemQty ? posText(" · {v0} ชิ้น", { v0: deposit.itemQty }) : ""} {" " + posText("· ค้าง ฿")}{baht(deposit.balanceDue)}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
              <span className="pos-block-hint">
                {posText("กรณีมีออเดอร์จาก Inbox / Customer 360 อยู่แล้ว ให้เลือกบิลจากรายการนี้เพื่อรับมัดจำ ไม่ต้องพิมพ์ UUID หรือบาร์โค้ดสินค้าเอง") + " "}</span>
            </label>
            <div className="pos-deposit-existing-fields">
              <label style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                <span style={{ fontSize: 12, color: "var(--pos-muted)" }}>{posText("ยอดที่จะรับครั้งนี้")}</span>
                <input className="pos-num" inputMode="decimal" value={depositAmount}
                       onChange={(e) => setDepositAmount(e.target.value.replace(/[^0-9.]/g, ""))}
                       placeholder="0.00" style={{ textAlign: "right" }} />
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                <span style={{ fontSize: 12, color: "var(--pos-muted)" }}>{posText("วิธีรับเงิน")}</span>
                <select value={depositMethod} onChange={(e) => setDepositMethod(e.target.value)}>
                  <option value="CASH">{posText("เงินสด")}</option>
                  <option value="QR">QR</option>
                  <option value="CARD">{posText("บัตร")}</option>
                  <option value="BANK_TRANSFER">{posText("โอนเงิน")}</option>
                  <option value="WALLET">Wallet</option>
                </select>
              </label>
            </div>
            <div className="pos-deposit-actions">
              <button disabled={busy || !depositCandidateOrders.some((order) => order.orderId === depositOrderId)}
                      onClick={() => void doDepositAction("take")}>{posText("รับมัดจำครั้งแรกจากบิลที่เลือก")}</button>
              <button disabled={busy || !deposits.some((deposit) => deposit.orderId === depositOrderId)}
                      onClick={() => void doDepositAction("add")}>{posText("รับมัดจำเพิ่ม")}</button>
              <button className="pos-shift-btn-primary"
                      disabled={busy || !deposits.some((deposit) => deposit.orderId === depositOrderId)}
                      onClick={() => void doDepositAction("settle")}>{posText("รับยอดคงเหลือ + ส่งของ")}</button>
            </div>
            {!depositOrderId && (
              <div className="pos-block-hint" style={{ marginTop: 6 }}>
                {posText("เลือกบิลก่อน ระบบจะเปิดเฉพาะคำสั่งที่ใช้ได้กับสถานะของบิลนั้น") + " "}</div>
            )}
            <div className="pos-deposit-close">
              <div className="pos-deposit-close-fields">
                <label style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                  <span style={{ fontSize: 12, color: "var(--pos-muted)", display: "inline-flex", alignItems: "center" }}>
                    {posText("ผลการปิดมัดจำ") + " "}<PosHelp title={posText("ผลการปิดมัดจำ")}>
                      {posText("ยกเลิกจะคืนของจองกลับสต็อก และลงเงินออกของกะนี้เท่ากับเงินสดที่คืนลูกค้า; ยึดมัดจำจะไม่มีเงินออก") + " "}</PosHelp>
                  </span>
                  <select value={depositOutcome}
                          onChange={(e) => setDepositOutcome(e.target.value as "CANCELLED" | "FORFEITED")}>
                    <option value="CANCELLED">{posText("ยกเลิกและต้องคืนมัดจำ")}</option>
                    <option value="FORFEITED">{posText("ยึดมัดจำ")}</option>
                  </select>
                </label>
                {depositOutcome === "CANCELLED" && (
                  <label style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                    <span style={{ fontSize: 12, color: "var(--pos-muted)" }}>{posText("เงินสดที่คืนลูกค้า")}</span>
                    <select value={depositCashFrom}
                            onChange={(e) => setDepositCashFrom(e.target.value as "DRAWER" | "OTHER")}>
                      <option value="DRAWER">{posText("หยิบจากลิ้นชักนี้")}</option>
                      <option value="OTHER">{posText("คืนทางอื่น ไม่ใช้เงินในลิ้นชัก")}</option>
                    </select>
                  </label>
                )}
                <label style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                  <span style={{ fontSize: 12, color: "var(--pos-muted)" }}>{posText("เหตุผลที่ปิดมัดจำ")}</span>
                  <input value={depositReason} onChange={(e) => setDepositReason(e.target.value)}
                         maxLength={300} placeholder={posText("ข้อความนี้จะแสดงในประวัติออเดอร์")} />
                </label>
                <button disabled={busy || !deposits.some((deposit) => deposit.orderId === depositOrderId)}
                        onClick={() => void doDepositAction("close")}>{posText("ปิดมัดจำ")}</button>
              </div>
              <div className="pos-block-hint">
                {posText("การปิดจะคืนสินค้าที่จองไว้ทันที · ส่วนที่รับมาเป็นเงินสด ระบบจะลงเป็นเงินออกของกะนี้ให้ ไม่ต้องบันทึกซ้ำ · ส่วนที่รับทางอื่นให้คืนตามช่องทางเดิม") + " "}</div>
            </div>
            </section>
          </div>

          {/* ค้นหา — เหตุผลอันดับหนึ่งที่หาใบมัดจำไม่เจอคือมันอยู่คนละสาขา ช่องนี้จึงค้น
              ทั้งร้าน แล้วบอกว่าใบนั้นอยู่สาขาไหน แทนที่จะตอบว่า "ไม่พบ" */}
          <section className="pos-deposit-panel pos-deposit-search">
            <div className="pos-block-title">{posText("ค้นหามัดจำ")}</div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <input
                value={depositSearch}
                onChange={(e) => setDepositSearch(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") void refreshDeposits(); }}
                placeholder={posText("เลขบิล / ชื่อลูกค้า / เบอร์โทร / รหัสสมาชิก")}
                style={{ flex: 1 }}
              />
              <button onClick={() => void refreshDeposits()}>{posText("ค้นหา")}</button>
              {depositSearched && (
                <button onClick={() => { setDepositSearch(""); void refreshDeposits(""); }}>{posText("ล้าง")}</button>
              )}
            </div>
            <div className="pos-block-hint" style={{ marginTop: 6 }}>
              {posText("ค้นทุกสาขาของร้าน — ใบที่จองของไว้สาขาอื่นจะขึ้นให้เห็น แต่ทำรายการที่เครื่องนี้ไม่ได้") + " "}</div>
            {depositSearched && (
              depositSearchResults.length === 0 ? (
                <div className="pos-block-hint" style={{ marginTop: 8 }}>{posText("ไม่พบมัดจำที่เปิดอยู่จากคำค้นนี้")}</div>
              ) : (
                <div style={{ marginTop: 8 }}>
                  {depositSearchResults.map((deposit) => renderDepositRow(deposit))}
                </div>
              )
            )}
          </section>

          <section className="pos-deposit-panel pos-deposit-open-list">
            <div className="pos-block-title">{posText("รายการที่ยังเปิดอยู่ (")}{deposits.length})</div>
            {deposits.length === 0 ? (
              <div className="pos-block-hint">{posText("ไม่มีมัดจำค้างของสาขานี้")}</div>
            ) : deposits.map((deposit) => renderDepositRow(deposit))}
          </section>
        </div>
      )}

      {tab === "shift" && (
        <div className="pos-shift-page">
          {session?.shift ? (
            <>
              <div className="pos-shift-head pos-shift-title">
                <div className="pos-block-title" style={{ marginBottom: 0 }}>{posText("กะขายของเครื่องนี้")}</div>
                <span className="pos-chip pos-chip--ok">
                  {posText("กะเปิดอยู่")}{session.device.code ? ` · ${session.device.code}` : ""}
                </span>
              </div>

              {/* ข้อมูลหัวกะเป็นการ์ดตัวเลข ไม่ใช่สามบรรทัดเรียงกัน — แคชเชียร์
                  อ่านจากระยะยืนขาย ไม่ได้ก้มอ่านเหมือนอ่านเอกสาร */}
              <div className="pos-stats pos-shift-summary">
                <div className="pos-stat">
                  <div className="pos-stat-label">{posText("เปิดกะ")}</div>
                  <div className="pos-stat-value">
                    {new Date(session.shift.openedAt).toLocaleTimeString(posText.locale, { hour: "2-digit", minute: "2-digit" })}
                  </div>
                  <div className="pos-stat-hint">{new Date(session.shift.openedAt).toLocaleDateString(posText.locale)}</div>
                </div>
                <div className="pos-stat">
                  <div className="pos-stat-label">{posText("เงินตั้งต้นในลิ้นชัก")}</div>
                  <div className="pos-stat-value">฿{baht(session.shift.openingFloat)}</div>
                  <div className="pos-stat-hint">{posText("รับจากผู้จัดการตอนเปิดกะ")}</div>
                </div>
                <div className="pos-stat">
                  <div className="pos-stat-label">{posText("คืนสินค้าในกะนี้")}</div>
                  <div className="pos-stat-value">
                    {shiftReturnSummary.count} {" " + posText("บิล · ฿")}{baht(shiftReturnSummary.total)}
                  </div>
                  {shiftReturnSummary.pendingCount > 0 ? (
                    <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 6 }}>
                      <div className="pos-stat-hint pos-stat-hint--warn">
                        {posText("รอยืนยันคืนเงินจริง") + " "}{shiftReturnSummary.pendingCount} {" " + posText("รายการ ฿")}{baht(shiftReturnSummary.pendingTotal)}
                      </div>
                      <button
                        type="button"
                        className="pos-btn-ghost"
                        style={{ fontSize: 12, padding: "5px 10px" }}
                        onClick={openPendingRefundQueue}
                      >
                        {posText("ไปจัดการรายการค้าง") + " "}</button>
                    </div>
                  ) : (
                    <div className="pos-stat-hint">{posText("ไม่มีรายการรอยืนยัน")}</div>
                  )}
                </div>
              </div>

              <div className="pos-shift-work-grid">
              {/* ---- ค่าใช้จ่ายเงินสดย่อย (9.7) -----------------------
                  แยกออกจาก drawer movement เพราะนำฝากธนาคาร/ย้ายเงินทอน
                  ไม่ใช่ต้นทุน ส่วนเงินที่เข้าออกจริงยังลง movement ให้สูตรปิดกะ */}
              <div className="pos-block pos-shift-panel pos-shift-expense">
                <div className="pos-shift-head" style={{ marginBottom: 8 }}>
                  <div className="pos-block-title" style={{ marginBottom: 0, flex: 1, display: "flex", alignItems: "center" }}>
                    {posText("ค่าใช้จ่ายหน้าร้าน") + " "}<PosHelp title={posText("ค่าใช้จ่ายหน้าร้าน")}>
                      {posText("จ่ายทันทีคือยอดซื้อที่จบแล้ว เบิกไปซื้อก่อนต้องกลับมาปิดยอด เงินสดย่อยอยู่นอกลิ้นชัก และสำรองจ่ายส่วนตัวไม่ทำให้เงินในลิ้นชักลด") + " "}</PosHelp>
                  </div>
                  <button type="button" onClick={() => void refreshExpenses()}
                          style={{ padding: "6px 12px", fontSize: 12, minHeight: 34 }}>
                    {posText("โหลดรายการ") + " "}</button>
                </div>
                <div className="pos-block-hint" style={{ marginBottom: 8 }}>
                  {posText("ใช้สำหรับค่าน้ำแข็ง วัตถุดิบ ถุง หรือเบิกเงินไปซื้อของ · นำฝากธนาคารให้ใช้ “เงินเข้า–ออกลิ้นชัก” ด้านล่าง") + " "}</div>
                <div className="pos-expense-grid">
                  <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    <span style={{ fontSize: 12, color: "var(--pos-muted)", display: "inline-flex", alignItems: "center" }}>
                      {posText("วิธีจ่าย") + " "}<PosHelp title={posText("เลือกแหล่งเงิน")}>
                        {posText("เลือกตามเงินที่ออกจริง เพราะแต่ละแบบกระทบลิ้นชัก เงินสดย่อย และขั้นตอนอนุมัติไม่เหมือนกัน") + " "}</PosHelp>
                    </span>
                    <select value={expenseMode} onChange={(e) => setExpenseMode(e.target.value as PosExpenseEntryMode)}>
                      <option value="DIRECT">{posText("จ่ายให้ผู้ขายทันที")}</option>
                      <option value="ADVANCE">{posText("เบิกเงินไปซื้อก่อน")}</option>
                      <option value="PETTY_CASH" disabled={pettyCashBalance <= 0}>
                        {posText("เงินสดย่อยร้าน · คงเหลือ ฿")}{baht(pettyCashBalance)}
                      </option>
                      {canUsePersonalFunds && (
                        <option value="PERSONAL">{posText("เจ้าของคนเดียว · สำรองจ่ายส่วนตัว")}</option>
                      )}
                    </select>
                  </label>
                  <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    <span style={{ fontSize: 12, color: "var(--pos-muted)" }}>{posText("หมวด")}</span>
                    <select value={expenseCategory}
                            onChange={(e) => setExpenseCategory(e.target.value as PosExpenseCategory)}>
                      {(Object.entries(POS_EXPENSE_CATEGORY_LABELS(posText)) as Array<[PosExpenseCategory, string]>).map(([value, label]) => (
                        <option key={value} value={value}>{label}</option>
                      ))}
                    </select>
                  </label>
                  <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    <span style={{ fontSize: 12, color: "var(--pos-muted)" }}>
                      {expenseMode === "ADVANCE" ? posText("ยอดที่เบิก")
                        : expenseMode === "PETTY_CASH" ? posText("ยอดที่จ่ายจากเงินสดย่อย")
                        : expenseMode === "PERSONAL" ? posText("ยอดที่สำรองจ่าย") : posText("ยอดที่จ่าย")}
                    </span>
                    <input ref={expenseAmountRef} className="pos-num" inputMode="decimal" value={expenseAmount}
                           onChange={(e) => setExpenseAmount(e.target.value.replace(/[^0-9.]/g, ""))}
                           placeholder="0.00" style={{ textAlign: "right" }} />
                  </label>
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
                  <input ref={expenseDescriptionRef} value={expenseDescription} onChange={(e) => setExpenseDescription(e.target.value)}
                         maxLength={200} placeholder={posText("รายละเอียด เช่น ค่าน้ำแข็ง 5 กระสอบ")}
                         style={{ minWidth: 240, flex: 2 }} />
                  <input value={expensePayee} onChange={(e) => setExpensePayee(e.target.value)}
                         maxLength={160} placeholder={posText("ผู้รับเงิน/ร้านค้า (ถ้ามี)")}
                         style={{ minWidth: 180, flex: 1 }} />
                  <input ref={expenseReceiptRefRef} value={expenseReceiptRef} onChange={(e) => setExpenseReceiptRef(e.target.value)}
                         maxLength={300} placeholder={expenseMode === "PERSONAL" || expenseMode === "PETTY_CASH"
                           ? posText("เลขที่ใบเสร็จ/หลักฐาน (จำเป็น)")
                           : posText("เลขที่ใบเสร็จ/หลักฐาน (ถ้ามี)")}
                         style={{ minWidth: 190, flex: 1 }} />
                </div>
                {expenseMode === "PERSONAL" ? (
                  <div className="pos-approve pos-approve--personal">
                    <div className="pos-approve-why">
                      {posText("โหมดเจ้าของคนเดียว · บันทึกค่าใช้จ่ายจากเงินส่วนตัวโดยไม่หักเงินในลิ้นชัก และต้องระบุเลขที่ใบเสร็จหรือหลักฐาน") + " "}</div>
                    <button type="button" disabled={busy} onClick={() => void createExpense()}>
                      {posText("บันทึกเงินส่วนตัว") + " "}</button>
                  </div>
                ) : expenseMode === "PETTY_CASH" ? (
                  <div className="pos-approve pos-approve--petty">
                    <div className="pos-approve-why">
                      {posText("จ่ายจากกระเป๋าเงินสดย่อยของสาขา · คงเหลือ ฿")}{baht(pettyCashBalance)}
                      {posText("· ไม่หักเงินในลิ้นชัก และต้องมีหลักฐาน") + " "}</div>
                    <button type="button" disabled={busy || pettyCashBalance <= 0} onClick={() => void createExpense()}>
                      {posText("จ่ายจากเงินสดย่อย") + " "}</button>
                  </div>
                ) : (
                  <div className="pos-approve">
                    <div className="pos-approve-why">
                      {expenseMode === "DIRECT"
                        ? posText("จ่ายเงินออกต้องมีหัวหน้ากด PIN ทุกครั้ง")
                        : posText("เบิกเงินออกต้องมีหัวหน้ากด PIN และต้องกลับมาปิดยอดก่อนปิดกะ")}
                    </div>
                    <div className="pos-approve-row">
                      <select ref={expenseApproverSelectRef} value={expenseApproverId} onChange={(e) => setExpenseApproverId(e.target.value)}>
                        <ApproverOptions session={session} permission="pos.cash.movement" excludeUserId={cashierId} placeholder={posText("— ผู้อนุมัติ —")} />
                      </select>
                      <input ref={expenseApproverPinRef} type="password" inputMode="numeric" value={expenseApproverPin}
                             onChange={(e) => setExpenseApproverPin(e.target.value.replace(/[^0-9]/g, ""))}
                             placeholder={posText("PIN หัวหน้า")} style={{ textAlign: "center" }} />
                      <button type="button" disabled={busy} onClick={() => void createExpense()}>
                        {expenseMode === "DIRECT" ? posText("บันทึกค่าใช้จ่าย") : posText("เบิกเงิน")}
                      </button>
                    </div>
                  </div>
                )}

                {expenses.length > 0 && (
                  <div style={{ marginTop: 10, borderTop: "1px solid var(--pos-line)", paddingTop: 6 }}>
                    {expenses.map((expense) => (
                      <div key={expense.id} className="pos-move-row" style={{ alignItems: "center" }}>
                        <span style={{ minWidth: 0 }}>
                          <span className={expense.status === "OPEN" ? "pos-chip pos-chip--warn" : "pos-chip pos-chip--ok"}>
                            {expense.status === "OPEN" ? posText("รอปิดยอด") : posText("ปิดยอดแล้ว")}
                          </span>{" "}
                          {expense.fundingSource === "PERSONAL" && (
                            <><span className="pos-chip pos-chip--personal">{posText("เงินส่วนตัว")}</span>{" "}</>
                          )}
                          {expense.fundingSource === "PETTY_CASH" && (
                            <><span className="pos-chip pos-chip--petty">{posText("เงินสดย่อย")}</span>{" "}</>
                          )}
                          <b>{POS_EXPENSE_CATEGORY_LABELS(posText)[expense.category]}</b> · {expense.description}
                          {expense.payee ? ` · ${expense.payee}` : ""}
                          <span style={{ display: "block", color: "var(--pos-muted)", fontSize: 12, marginTop: 3 }}>
                            {expense.kind === "ADVANCE"
                              ? posText("เบิก ฿{v0}{v1}", { v0: baht(expense.advancedAmount), v1: expense.actualAmount == null ? "" : posText(" · ใช้จริง ฿{v0}", { v0: baht(expense.actualAmount) }) })
                              : posText("จ่าย ฿{v0}", { v0: baht(expense.actualAmount ?? expense.advancedAmount) })}
                            {expense.returnedAmount > 0 ? posText(" · คืน ฿{v0}", { v0: baht(expense.returnedAmount) }) : ""}
                            {expense.extraCashOut > 0 ? posText(" · จ่ายเพิ่ม ฿{v0}", { v0: baht(expense.extraCashOut) }) : ""}
                            {expense.receiptRef ? posText(" · หลักฐาน {v0}", { v0: expense.receiptRef }) : ""}
                            {expense.fundingSource === "PERSONAL" || expense.fundingSource === "PETTY_CASH"
                              ? posText(" · ไม่กระทบยอดลิ้นชัก") : ""}
                            {expense.approvedByName ? posText(" · อนุมัติ {v0}", { v0: expense.approvedByName }) : ""}
                          </span>
                        </span>
                        {expense.status === "OPEN" ? (
                          <button type="button" disabled={busy} onClick={() => openExpenseSettlement(expense)}
                                  style={{ padding: "6px 12px", fontSize: 12, flex: "none" }}>
                            {posText("ปิดยอด") + " "}</button>
                        ) : (
                          <span className="pos-num" style={{ flex: "none" }}>฿{baht(expense.actualAmount ?? 0)}</span>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {settleExpenseId && (() => {
                  const target = expenses.find((expense) => expense.id === settleExpenseId);
                  if (!target) return null;
                  const actual = Number(settleActualAmount || 0);
                  const difference = Math.round((target.advancedAmount - actual) * 100) / 100;
                  return (
                    <div className="pos-approve" style={{ marginTop: 10 }}>
                      <div className="pos-approve-why">
                        {posText("ปิดยอดเบิก “")}{target.description}{posText("” · เบิกไว้ ฿")}{baht(target.advancedAmount)}
                      </div>
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
                        <input ref={settleActualAmountRef} className="pos-num" inputMode="decimal" value={settleActualAmount}
                               onChange={(e) => setSettleActualAmount(e.target.value.replace(/[^0-9.]/g, ""))}
                               placeholder={posText("ยอดซื้อจริง")} style={{ width: 150, textAlign: "right" }} />
                        <input ref={settleReceiptRefRef} value={settleReceiptRef} onChange={(e) => setSettleReceiptRef(e.target.value)}
                               maxLength={300} placeholder={posText("เลขที่ใบเสร็จ/หลักฐาน")}
                               style={{ minWidth: 200, flex: 1 }} />
                        <span style={{ alignSelf: "center", fontSize: 12, color: difference >= 0 ? "var(--pos-money)" : "var(--pos-warn)" }}>
                          {difference > 0 ? posText("ต้องคืนลิ้นชัก ฿{v0}", { v0: baht(difference) })
                            : difference < 0 ? posText("ต้องจ่ายเพิ่ม ฿{v0}", { v0: baht(Math.abs(difference)) }) : posText("ยอดพอดีกับที่เบิก")}
                        </span>
                      </div>
                      <div className="pos-approve-row">
                        <select ref={settleApproverSelectRef} value={settleApproverId} onChange={(e) => setSettleApproverId(e.target.value)}>
                          <ApproverOptions session={session} permission="pos.cash.movement" excludeUserId={cashierId} placeholder={posText("— ผู้อนุมัติปิดยอด —")} />
                        </select>
                        <input ref={settleApproverPinRef} type="password" inputMode="numeric" value={settleApproverPin}
                               onChange={(e) => setSettleApproverPin(e.target.value.replace(/[^0-9]/g, ""))}
                               placeholder={posText("PIN หัวหน้า")} style={{ textAlign: "center" }} />
                        <button type="button" disabled={busy} onClick={() => void settleExpense()}>{posText("ยืนยันปิดยอด")}</button>
                        <button type="button" disabled={busy} className="pos-btn-ghost"
                                onClick={() => setSettleExpenseId(null)}>{posText("ยกเลิก")}</button>
                      </div>
                    </div>
                  );
                })()}
              </div>

                <div className="pos-shift-side">
                  <div className="pos-shift-close pos-shift-panel">
                    <div className="pos-block-title">{posText("ปิดกะ")}</div>
                    {/* ปิดกะขณะมีของค้างในตะกร้าไม่ได้ — บิลที่ยังไม่จบจะหายไปกับกะ */}
                  {cart.length > 0 || openItems.length > 0 ? (
                    <PosDismissibleAlert className="pos-note pos-note--warn">
                      {posText("ยังมีสินค้าค้างในตะกร้า — ปิดบิลให้จบหรือล้างบิลก่อนปิดกะ") + " "}</PosDismissibleAlert>
                  ) : (
                    <div style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
                      <label style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                        <span style={{ fontSize: 12, color: "var(--pos-muted)", display: "inline-flex", alignItems: "center" }}>
                          {posText("เงินที่นับได้ในลิ้นชัก") + " "}<PosHelp title={posText("ยอดนับปิดกะ")}>
                            {posText("ให้นับเงินสดจริงทั้งหมดในลิ้นชัก ระบบจะเทียบกับเงินตั้งต้น ยอดขาย เงินคืน และเงินเข้าออกที่บันทึกไว้ หลังปิดกะจึงแสดงผลต่าง") + " "}</PosHelp>
                        </span>
                        <input
                          ref={countedCashRef}
                          value={countedCash}
                          onChange={(e) => setCountedCash(e.target.value)}
                          inputMode="decimal"
                          placeholder="0.00"
                          className="pos-num"
                          style={{ fontSize: 15, width: 170, textAlign: "right" }}
                        />
                      </label>
                      <button
                        className="pos-shift-btn-primary"
                        disabled={busy || !cashierId || !pin || !countedCash}
                        onClick={() => void shiftAction("close")}
                        style={{ padding: "10px 18px" }}
                      >
                        {posText("ปิดกะ + นับเงิน") + " "}</button>
                      {shiftReport?.expectedCashHidden && (
                        <span style={{ fontSize: 12, color: "var(--pos-muted)", paddingBottom: 12 }}>
                          {posText("โหมดนับปิดตา — ยอดที่ควรมีจะแสดงหลังกดปิดกะ") + " "}</span>
                      )}
                    </div>
                  )}

                  </div>
                  <div className="pos-petty-wallet pos-shift-panel">
                    <div className="pos-petty-wallet-head">
                      <span>
                        <b>{posText("กระเป๋าเงินสดย่อยสาขา")}</b>
                        <small>{posText("อยู่นอกลิ้นชัก POS")}</small>
                      </span>
                      <strong>฿{baht(pettyCashBalance)}</strong>
                    </div>
                    {canManagePettyCash && (
                      <div className="pos-petty-fund-grid">
                        <select value={pettyFundSource}
                                onChange={(e) => setPettyFundSource(e.target.value as "OWNER_PERSONAL" | "BUSINESS_ACCOUNT")}>
                          <option value="OWNER_PERSONAL">{posText("เติมจากเงินเจ้าของ")}</option>
                          <option value="BUSINESS_ACCOUNT">{posText("เติมจากบัญชีร้าน")}</option>
                        </select>
                        <input ref={pettyFundAmountRef} className="pos-num" inputMode="decimal" value={pettyFundAmount}
                               onChange={(e) => setPettyFundAmount(e.target.value.replace(/[^0-9.]/g, ""))}
                               placeholder={posText("จำนวนเงิน")} style={{ textAlign: "right" }} />
                        <input ref={pettyFundReasonRef} value={pettyFundReason} onChange={(e) => setPettyFundReason(e.target.value)}
                               maxLength={200} placeholder={posText("เหตุผล เช่น เงินสดย่อยประจำสัปดาห์")} />
                        <input ref={pettyFundEvidenceRef} value={pettyFundEvidence} onChange={(e) => setPettyFundEvidence(e.target.value)}
                               maxLength={300} placeholder={posText("หลักฐาน/เลขอ้างอิง (จำเป็น)")} />
                        <button type="button" disabled={busy} onClick={() => void fundPettyCash()}>{posText("เติมเงินสดย่อย")}</button>
                      </div>
                    )}
                    {!canManagePettyCash && (
                      <div className="pos-approve pos-approve--petty" style={{ marginTop: 8 }}>
                        <div className="pos-approve-why">
                          {expenseAccessError
                            ? posText("ยังใช้งานไม่ได้: {v0}", { v0: expenseAccessError })
                            : pettyCashBalance <= 0
                              ? posText("ยอดเป็น ฿0.00 และบัญชีนี้ไม่มีสิทธิ์เติมเงินสดย่อย")
                              : posText("บัญชีนี้ใช้ยอดที่มีจ่ายค่าใช้จ่ายได้ แต่ไม่มีสิทธิ์เติมเงินเพิ่ม")}
                          <br />
                          {posText("วิธีเติม: เลือกบัญชี Administrator ด้านบน ใส่ PIN แล้วกด “ตรวจสิทธิ์/ยอดใหม่” จากนั้นระบุแหล่งเงิน จำนวน เหตุผล และหลักฐาน") + " "}</div>
                        <button type="button" disabled={busy || !cashierId || !pin} onClick={() => void refreshExpenses()}>
                          {posText("ตรวจสิทธิ์/ยอดใหม่") + " "}</button>
                      </div>
                    )}
                    {pettyCashEntries.length > 0 && (
                      <div className="pos-petty-history">
                        {pettyCashEntries.slice(0, 5).map((entry) => (
                          <div key={entry.id} className="pos-move-row">
                            <span>
                              <span className={entry.direction === "IN" ? "pos-move-dir--in" : "pos-move-dir--out"}>
                                {entry.direction === "IN" ? posText("เติม") : posText("จ่าย")}
                              </span>
                              {" · "}{entry.reason} {" " + posText("· หลักฐาน") + " "}{entry.evidenceRef}
                            </span>
                            <span className="pos-num">{entry.direction === "IN" ? "+" : "−"}฿{baht(entry.amount)}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="pos-shift-ops-grid">
              {/* ---- เงินเข้า-ออกลิ้นชัก (7.97) ------------------------
                  ก่อนมีส่วนนี้ การถอนเงินไปฝากกลางกะทำให้ปิดกะขึ้นเงินขาดทุกครั้ง
                  โดยไม่มีที่ให้อธิบาย · เงินออกต้องมีหัวหน้ากด PIN เงินเข้าไม่ต้อง */}
              <div className="pos-block pos-shift-panel pos-shift-cash-movement">
                <div className="pos-block-title" style={{ display: "flex", alignItems: "center" }}>
                  {posText("เงินเข้า–ออกลิ้นชัก") + " "}<PosHelp title={posText("เงินเข้าออกที่ไม่ใช่ยอดขาย")}>
                    {posText("ใช้กับนำส่งธนาคาร ย้ายเงิน หรือเติมเงินทอนจากภายนอกเท่านั้น ยอดขายเงินสดและเงินคืนจะลงลิ้นชักอัตโนมัติ ห้ามบันทึกซ้ำที่นี่") + " "}</PosHelp>
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  <select value={cashMoveDir} onChange={(e) => {
                    setCashMoveDir(e.target.value as "IN" | "OUT");
                    setCashMoveExternalConfirmed(false);
                  }}
                          style={{ fontSize: 14, minWidth: 140 }}>
                    <option value="OUT">{posText("นำเงินออก")}</option>
                    <option value="IN">{posText("เติมเงินจากภายนอก (ไม่ใช่ยอดขาย)")}</option>
                  </select>
                  <input ref={cashMoveAmountRef} value={cashMoveAmount} onChange={(e) => setCashMoveAmount(e.target.value.replace(/[^0-9.]/g, ""))}
                         inputMode="decimal" placeholder={posText("จำนวนเงิน")} className="pos-num"
                         style={{ fontSize: 14, width: 130, textAlign: "right" }} />
                  <input ref={cashMoveReasonRef} value={cashMoveReason} onChange={(e) => setCashMoveReason(e.target.value)} maxLength={200}
                         placeholder={cashMoveDir === "IN" ? posText("ที่มา เช่น เติมเงินทอนจากเงินเจ้าของ") : posText("เหตุผล เช่น นำส่งธนาคาร")}
                         style={{ fontSize: 14, minWidth: 200, flex: 1 }} />
                </div>
                {cashMoveDir === "IN" && (
                  <div className="pos-approve">
                    <div className="pos-approve-why">
                      {posText("ยอดขายเงินสดเข้ายอดลิ้นชักอัตโนมัติทันทีเมื่อขายสำเร็จ ห้ามนำยอดขายมาบันทึกซ้ำที่นี่") + " "}</div>
                    <label style={{ display: "flex", alignItems: "flex-start", gap: 8, fontSize: 12, cursor: "pointer" }}>
                      <input
                        type="checkbox"
                        checked={cashMoveExternalConfirmed}
                        onChange={(e) => setCashMoveExternalConfirmed(e.target.checked)}
                        style={{ marginTop: 2 }}
                      />
                      <span>{posText("ยืนยันว่าเงินนี้มาจากนอกยอดขาย เช่น เงินทอนเพิ่มจากเจ้าของหรือรับโอนจากลิ้นชักอื่น")}</span>
                    </label>
                  </div>
                )}
                {cashMoveDir === "OUT" && (
                  <div className="pos-approve">
                    <div className="pos-approve-why">{posText("เงินออกจากลิ้นชักต้องมีหัวหน้ากด PIN ทุกครั้ง")}</div>
                    <div className="pos-approve-row">
                      <select ref={cashApproverSelectRef} value={cashApproverId} onChange={(e) => setCashApproverId(e.target.value)}
                              style={{ fontSize: 14 }}>
                        <ApproverOptions session={session} permission="pos.cash.movement" excludeUserId={cashierId} placeholder={posText("— ผู้อนุมัติ —")} />
                      </select>
                      <input ref={cashApproverPinRef} type="password" inputMode="numeric" value={cashApproverPin}
                             onChange={(e) => setCashApproverPin(e.target.value.replace(/[^0-9]/g, ""))}
                             placeholder={posText("PIN หัวหน้า")} style={{ fontSize: 14, textAlign: "center" }} />
                    </div>
                  </div>
                )}
                <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 8, flexWrap: "wrap" }}>
                  <button onClick={() => void doCashMovement()} disabled={busy} style={{ padding: "9px 16px" }}>
                    {posText("บันทึกรายการ") + " "}</button>
                  <span style={{ fontSize: 12, color: "var(--pos-muted)" }}>
                    {posText("ใช้เฉพาะเงินที่เข้า/ออกนอกการขาย · ทุกรายการเข้าสูตรเงินในลิ้นชักของกะนี้") + " "}</span>
                </div>
                {cashMoves.length > 0 && (
                  <div style={{ marginTop: 10, borderTop: "1px solid var(--pos-line)", paddingTop: 6 }}>
                    {cashMoves.map((m) => (
                      <div key={m.id} className="pos-move-row">
                        <span>
                          <span className={m.direction === "IN" ? "pos-move-dir--in" : "pos-move-dir--out"}>
                            {m.direction === "IN" ? posText("เงินนอกยอดขายเข้า") : posText("ออก")}
                          </span>{" "}
                          · {m.reason}
                          {m.approvedByName ? posText(" · อนุมัติ {v0}", { v0: m.approvedByName }) : ""}
                        </span>
                        <span className="pos-num">฿{baht(m.amount)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* ---- เปิดลิ้นชักโดยไม่ขาย (8.0) ------------------------
                  ห้ามไม่ได้จริง (ทุกลิ้นชักมีคันโยกฉุกเฉินใต้เครื่อง) จึงทำให้ทางที่
                  ถูกต้องสะดวกกว่าทางลัด: กดปุ่มนี้แล้วลิ้นชักเปิดให้เลยถ้าต่อเครื่องพิมพ์ไว้ */}
              <div className="pos-block pos-shift-panel pos-shift-no-sale">
                <div className="pos-shift-head" style={{ marginBottom: 8 }}>
                  <div className="pos-block-title" style={{ marginBottom: 0 }}>{posText("เปิดลิ้นชักโดยไม่ขาย")}</div>
                  {shiftReport && (
                    <span className="pos-chip">{posText("กะนี้") + " "}{shiftReport.noSaleCount} {" " + posText("ครั้ง")}</span>
                  )}
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <input
                    ref={noSaleReasonRef}
                    value={noSaleReason}
                    onChange={(e) => setNoSaleReason(e.target.value)}
                    maxLength={200}
                    placeholder={posText("เหตุผล เช่น แลกแบงก์ย่อยให้ลูกค้า")}
                    style={{ fontSize: 14, minWidth: 240, flex: 1 }}
                  />
                  <button onClick={() => void doNoSale()} disabled={busy} style={{ padding: "9px 16px" }}>
                    {posText("บันทึก + เปิดลิ้นชัก") + " "}</button>
                </div>
                <div className="pos-block-hint">{posText("ทุกครั้งที่เปิดจะถูกบันทึกและนับรวมในสรุปกะ")}</div>
              </div>

              </div>

              {/* ---- สรุปกะ X-report (7.97) ---------------------------
                  กระดาษที่ผู้จัดการเซ็นรับเงินจากแคชเชียร์ทุกกะ */}
              <div className="pos-block pos-shift-panel pos-shift-report">
                <div className="pos-shift-head" style={{ marginBottom: 8 }}>
                  <div className="pos-block-title" style={{ marginBottom: 0, flex: 1 }}>{posText("สรุปกะ")}</div>
                  <button onClick={() => void loadShiftReport()} style={{ padding: "6px 14px", fontSize: 13, minHeight: 36 }}>
                    {posText("ดูสรุปกะ") + " "}</button>
                  {shiftReport && (
                    <>
                      <button onClick={() => printBrowserTarget("shift", "pos-open-shift-report")} style={{ padding: "6px 14px", fontSize: 13, minHeight: 36 }}>
                        {posText("พิมพ์") + " "}</button>
                      <button
                        onClick={() => void downloadShiftReport(shiftReport.shiftId)}
                        disabled={shiftExportBusy}
                        style={{ padding: "6px 14px", fontSize: 13, minHeight: 36 }}
                      >
                        {shiftExportBusy ? posText("กำลังสร้างไฟล์…") : posText("ดาวน์โหลดรายละเอียดกะ")}
                      </button>
                    </>
                  )}
                </div>
                {shiftReport && (
                  <div id="pos-open-shift-report" className="pos-report">
                    <div data-pos-print-only>
                      <h1 style={{ margin: "0 0 4mm", fontSize: 22 }}>{posText("X Report · สรุปกะ")}</h1>
                      <div style={{ marginBottom: "5mm", fontSize: 12 }}>
                        {posText("กะ") + " "}{shiftReport.shiftId} {" " + posText("· เปิด") + " "}{new Date(shiftReport.openedAt).toLocaleString(posText.locale)}
                      </div>
                    </div>
                    <div className="pos-report-meta">
                      {posText("เครื่อง") + " "}{shiftReport.deviceCode}{shiftReport.locationName ? ` · ${shiftReport.locationName}` : ""}
                    </div>
                    <div className="pos-report-grid">
                      <span>{posText("ยอดขายสุทธิ ·") + " "}{shiftReport.billCount} {" " + posText("บิล")}</span><span>฿{baht(shiftReport.salesTotal)}</span>
                      <span>{posText("ส่วนลดรวม")}</span><span>฿{baht(shiftReport.discountTotal)}</span>
                      {/* ยอดขายไม่รวมยอดปัดเศษ แต่เงินที่รับรวม — ไม่มีบรรทัดนี้ ผลรวมวิธีชำระ
                          ด้านล่างจะไม่เท่ากับยอดขายด้านบนโดยไม่มีอะไรอธิบาย */}
                      {shiftReport.roundingTotal !== 0 && (
                        <>
                          <span>{posText("ปัดเศษเงินสด")}</span><span>฿{baht(shiftReport.roundingTotal)}</span>
                        </>
                      )}
                      <span>{posText("ยกเลิกบิล") + " "}{shiftReport.voidCount} {" " + posText("ใบ")}</span><span>฿{baht(shiftReport.voidTotal)}</span>
                      <span>{posText("คืนสินค้า") + " "}{shiftReport.returnCount} {" " + posText("บิล")}</span><span>฿{baht(shiftReport.returnTotal)}</span>
                    </div>
                    <div className="pos-report-sep pos-report-grid">
                      {shiftReport.byMethod.map((m) => (
                        <Fragment key={m.method}>
                          <span>{m.method} · {m.count} {" " + posText("รายการ")}</span><span>฿{baht(m.amount)}</span>
                        </Fragment>
                      ))}
                    </div>
                    <div className="pos-report-sep pos-report-grid">
                      {shiftReport.byCashier.map((c) => (
                        <Fragment key={c.cashier}>
                          <span>{c.cashier} · {c.billCount} {" " + posText("บิล")}</span><span>฿{baht(c.amount)}</span>
                        </Fragment>
                      ))}
                    </div>
                    <div className="pos-report-sep pos-report-grid">
                      <span>{posText("เงินตั้งต้น")}</span><span>฿{baht(shiftReport.openingFloat)}</span>
                      <span>{posText("เงินนอกยอดขายเข้าลิ้นชัก")}</span><span>฿{baht(shiftReport.cashIn)}</span>
                      <span>{posText("เงินออกจากลิ้นชัก")}</span><span>฿{baht(shiftReport.cashOut)}</span>
                      <span>{posText("คืนเงินสด")}</span><span>฿{baht(shiftReport.cashRefunds)}</span>
                      <span>{posText("ค่าใช้จ่ายหน้าร้าน ·") + " "}{shiftReport.expenseCount} {" " + posText("รายการ")}</span>
                      <span>฿{baht(shiftReport.expenseTotal)}</span>
                      {shiftReport.personalExpenseCount > 0 && (
                        <>
                          <span style={{ color: "var(--pos-accent)" }}>
                            {posText("ในจำนวนนี้เจ้าของสำรองจ่าย ·") + " "}{shiftReport.personalExpenseCount} {" " + posText("รายการ") + " "}</span>
                          <span style={{ color: "var(--pos-accent)" }}>฿{baht(shiftReport.personalExpenseTotal)}</span>
                        </>
                      )}
                      {shiftReport.pettyCashExpenseCount > 0 && (
                        <>
                          <span style={{ color: "var(--pos-money)" }}>
                            {posText("ในจำนวนนี้จ่ายจากเงินสดย่อย ·") + " "}{shiftReport.pettyCashExpenseCount} {" " + posText("รายการ") + " "}</span>
                          <span style={{ color: "var(--pos-money)" }}>฿{baht(shiftReport.pettyCashExpenseTotal)}</span>
                        </>
                      )}
                      {shiftReport.openExpenseCount > 0 && (
                        <>
                          <span style={{ color: "var(--pos-warn)" }}>{posText("เงินเบิกยังไม่ปิดยอด ·") + " "}{shiftReport.openExpenseCount} {" " + posText("รายการ")}</span>
                          <span style={{ color: "var(--pos-warn)" }}>฿{baht(shiftReport.openExpenseAmount)}</span>
                        </>
                      )}
                      <span>{posText("เปิดลิ้นชักโดยไม่ขาย")}</span><span>{shiftReport.noSaleCount} {" " + posText("ครั้ง")}</span>
                    </div>
                    <div className="pos-report-sep">
                      {shiftReport.expectedCashHidden ? (
                        <div style={{ color: "var(--pos-muted)" }}>
                          {posText("เงินสดที่ควรมี — ซ่อนไว้จนกว่าจะปิดกะ (โหมดนับปิดตา)") + " "}</div>
                      ) : (
                        <div className="pos-report-grid pos-report-total">
                          <span>{posText("เงินสดที่ควรมี")}</span><span>฿{baht(shiftReport.expectedCash ?? 0)}</span>
                        </div>
                      )}
                      {shiftReport.countedCash != null && (
                        <div className="pos-report-grid" style={{ marginTop: 3 }}>
                          <span>{posText("นับได้")}</span><span>฿{baht(shiftReport.countedCash)}</span>
                          <span>{posText("ส่วนต่าง")}</span>
                          <span style={{ color: (shiftReport.cashVariance ?? 0) < 0 ? "var(--pos-danger)" : "var(--pos-money)" }}>
                            ฿{baht(shiftReport.cashVariance ?? 0)}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="pos-shift-opening pos-shift-panel">
                <div className="pos-block-title">{posText("กะขายของเครื่องนี้")}</div>
                <div style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
                  <label style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                    <span style={{ fontSize: 12, color: "var(--pos-muted)", display: "inline-flex", alignItems: "center" }}>
                      {posText("เงินตั้งต้นในลิ้นชัก") + " "}<PosHelp title={posText("เงินตั้งต้น")}>
                        {posText("เงินสดจริงที่ใส่ไว้สำหรับทอนก่อนเริ่มขาย ไม่ใช่ยอดขายและไม่ใช่วงเงินค่าใช้จ่าย") + " "}</PosHelp>
                    </span>
                    <input
                      ref={openingFloatRef}
                      value={openingFloat}
                      onChange={(e) => setOpeningFloat(e.target.value)}
                      inputMode="decimal"
                      placeholder="0.00"
                      className="pos-num"
                      style={{ fontSize: 15, width: 200, textAlign: "right" }}
                    />
                  </label>
                  <button
                    className="pos-shift-btn-primary"
                    disabled={busy || !cashierId || !pin}
                    onClick={() => void shiftAction("open")}
                    style={{ padding: "10px 18px" }}
                  >
                    {posText("เปิดกะ") + " "}</button>
                  {(!cashierId || !pin) && (
                    <span style={{ fontSize: 13, color: "var(--pos-warn)", paddingBottom: 12 }}>
                      {posText("เลือกผู้ขายและใส่ PIN ก่อน") + " "}</span>
                  )}
                </div>
              </div>
            </>
          )}

          <div className="pos-block pos-shift-panel pos-shift-history">
            <div className="pos-shift-head" style={{ marginBottom: 8 }}>
              <div style={{ flex: 1 }}>
                <div className="pos-block-title" style={{ marginBottom: 2 }}>{posText("ประวัติกะของเครื่องนี้")}</div>
                <div className="pos-block-hint">{posText("ย้อนดู Z Report และดาวน์โหลดรายการต้นทางเมื่อต้องตรวจยอด")}</div>
              </div>
              <button
                type="button"
                onClick={() => void loadShiftHistory()}
                style={{ padding: "6px 12px", fontSize: 12, minHeight: 34 }}
              >
                {shiftHistoryLoaded ? posText("โหลดใหม่") : posText("ดูกะย้อนหลัง")}
              </button>
            </div>
            {shiftHistoryLoaded && shiftHistory.length === 0 && (
              <div className="pos-block-hint">{posText("ยังไม่มีกะของเครื่องนี้")}</div>
            )}
            {shiftHistory.length > 0 && (
              <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
                {shiftHistory.map((row) => (
                  <div
                    key={row.id}
                    style={{
                      display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap",
                      border: shiftReport?.shiftId === row.id ? "1px solid var(--posx-info-line, #91caff)" : "1px solid var(--pos-line)",
                      background: shiftReport?.shiftId === row.id ? "var(--posx-info-bg, #e6f4ff)" : "var(--posx-surface, #fff)",
                      borderRadius: 10, padding: "9px 10px",
                    }}
                  >
                    <div style={{ flex: "1 1 240px", minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: 13 }}>
                        {new Date(row.openedAt).toLocaleDateString(posText.locale)} · {new Date(row.openedAt).toLocaleTimeString(posText.locale, { hour: "2-digit", minute: "2-digit" })}
                        {row.closedAt ? `–${new Date(row.closedAt).toLocaleTimeString(posText.locale, { hour: "2-digit", minute: "2-digit" })}` : ""}
                      </div>
                      <div className="pos-block-hint">
                        {row.status === "CLOSED"
                          ? posText("ปิดแล้ว{v0}", { v0: row.cashVariance == null ? "" : posText(" · ส่วนต่าง ฿{v0}", { v0: baht(row.cashVariance) }) })
                          : posText("กำลังเปิด")}
                      </div>
                    </div>
                    <button type="button" onClick={() => void loadShiftReport(row.id)} style={{ padding: "6px 10px", fontSize: 12 }}>
                      {posText("ดูสรุป") + " "}</button>
                    <button
                      type="button"
                      onClick={() => void downloadShiftReport(row.id)}
                      disabled={shiftExportBusy}
                      style={{ padding: "6px 10px", fontSize: 12 }}
                    >
                      {posText("Excel รายละเอียด") + " "}</button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {!session?.shift && shiftReport && (
            <div className="pos-block pos-shift-panel pos-shift-z-report">
              <div className="pos-shift-head" style={{ marginBottom: 8 }}>
                <div style={{ flex: 1 }}>
                  <div className="pos-block-title" style={{ marginBottom: 2 }}>{posText("Z Report ที่เลือก")}</div>
                  <div className="pos-block-hint">
                    {posText("เครื่อง") + " "}{shiftReport.deviceCode}{shiftReport.locationName ? ` · ${shiftReport.locationName}` : ""}
                  </div>
                </div>
                <button type="button" onClick={() => printBrowserTarget("shift", "pos-closed-shift-report")} style={{ padding: "6px 10px", fontSize: 12 }}>{posText("พิมพ์")}</button>
                <button
                  type="button"
                  onClick={() => void downloadShiftReport(shiftReport.shiftId)}
                  disabled={shiftExportBusy}
                  style={{ padding: "6px 10px", fontSize: 12 }}
                >
                  {posText("ดาวน์โหลดรายละเอียดกะ") + " "}</button>
              </div>
              <div id="pos-closed-shift-report" className="pos-report">
                <div data-pos-print-only>
                  <h1 style={{ margin: "0 0 4mm", fontSize: 22 }}>{posText("Z Report · สรุปปิดกะ")}</h1>
                  <div style={{ marginBottom: "5mm", fontSize: 12 }}>
                    {posText("กะ") + " "}{shiftReport.shiftId} {" " + posText("· เปิด") + " "}{new Date(shiftReport.openedAt).toLocaleString(posText.locale)}
                    {shiftReport.closedAt ? posText(" · ปิด {v0}", { v0: new Date(shiftReport.closedAt).toLocaleString(posText.locale) }) : ""}
                  </div>
                </div>
                <div className="pos-report-grid">
                  <span>{posText("ยอดขายสุทธิ ·") + " "}{shiftReport.billCount} {" " + posText("บิล")}</span><span>฿{baht(shiftReport.salesTotal)}</span>
                  <span>{posText("คืนสินค้า ·") + " "}{shiftReport.returnCount} {" " + posText("บิล")}</span><span>฿{baht(shiftReport.returnTotal)}</span>
                  <span>{posText("เงินสดที่ควรมี")}</span><span>฿{baht(shiftReport.expectedCash ?? 0)}</span>
                  <span>{posText("เงินสดที่นับได้")}</span><span>฿{baht(shiftReport.countedCash ?? 0)}</span>
                  <span>{posText("ส่วนต่าง")}</span>
                  <span style={{ color: (shiftReport.cashVariance ?? 0) < 0 ? "var(--pos-danger)" : "var(--pos-money)" }}>
                    ฿{baht(shiftReport.cashVariance ?? 0)}
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === "settings" && (
        <div className="pos-device-settings">
          <section className="pos-settings-section">
            <header className="pos-settings-section-head">
              <div><h2>{posText("การแสดงผล")}</h2><p>{posText("ภาษาที่ใช้บนหน้าเข้าใช้งานและหน้าขาย")}</p></div>
            </header>
            <div className="pos-settings-card pos-settings-row-card"><PosLanguageSetting /></div>
          </section>
          {hasDesktopManagedDisplayBridge()
            ? <ManagedDisplaySettings />
            : <section className="pos-settings-section">
              <header className="pos-settings-section-head">
                <div><h2>{posText("จอภายนอก")}</h2><p>{posText("จัดการจอลูกค้าและเสียงของจอเรียกคิว")}</p></div>
              </header>
              <div className="pos-settings-card">
                {hasDesktopCustomerDisplayBridge() && <CustomerDisplaySettings />}
                {hasDesktopPosBridge() && <div role="status" className="pos-settings-inline-warning">
                  {posText("จอเรียกคิวแบบจอที่สองต้องใช้ BMS POS+ Desktop รุ่นล่าสุด กรุณาอัปเดตแอปแล้วเปิดใหม่") + " "}</div>}
                {!hasDesktopManagedDisplayBridge() && <QueueBoardPreferenceSettings />}
              </div>
            </section>}

          <section className="pos-settings-section">
            <header className="pos-settings-section-head">
              <div><h2>{posText("คิวและการแจ้งเตือน")}</h2><p>{posText("เลือกสิ่งที่เครื่องนี้ต้องแสดงและส่งเสียง")}</p></div>
            </header>
            <div className="pos-settings-card pos-settings-row-card">
              <PickupQueueSettings
                enabled={pickupQueueEnabled}
                branchEnabled={session?.location?.pickupQueue?.enabled === true}
                managedDisplay={hasDesktopManagedDisplayBridge()}
                onChange={(next) => {
                  setPickupQueueEnabled(next);
                  if (deviceStorageNamespace) writePickupQueueEnabled(deviceStorageNamespace, next);
                }}
              />
              {(session?.businessArchetype === "restaurant" || pickupQueueActive) && (
                <div className="pos-settings-row">
                  <div className="pos-settings-row-copy">
                    <div className="pos-settings-row-title">{posText("เสียงเตือนออร์เดอร์เข้า")}</div>
                    <div className="pos-settings-row-description">{posText("แจ้งเมื่อมีออร์เดอร์ใหม่หรือคิวพร้อมรับ")}</div>
                    <div className="pos-settings-row-note">{posText("ตั้งค่าเฉพาะเครื่องนี้ · เครื่องขายกับจอครัวตั้งคนละแบบได้")}</div>
                  </div>
                  <div className="pos-settings-row-actions">
                    <span className="pos-settings-status" data-tone={alerts.settings.enabled ? "ready" : "muted"}>
                      {alerts.settings.enabled ? posText("เปิดอยู่") : posText("ปิดอยู่")}
                    </span>
                    <button type="button" className="pos-btn" onClick={() => setAlertSettingsOpen(true)}>{posText("ตั้งค่าเสียง")}</button>
                  </div>
                </div>
              )}
            </div>
          </section>

          <section className="pos-settings-section">
            <header className="pos-settings-section-head">
              <div><h2>{posText("เครื่องพิมพ์และเครื่องมือ")}</h2><p>{posText("ตั้งค่าอุปกรณ์ที่ใช้กับเครื่องขายนี้")}</p></div>
            </header>
            <div className="pos-settings-card pos-settings-printer-card">
              {hasDesktopKitchenPrinterBridge() && session?.businessArchetype === "restaurant" && <KitchenPrinterSettings />}
              {hasDesktopPrinterBridge() && <ReceiptPrinterSettings />}
              <div className="pos-settings-tools">
                <div className="pos-settings-row-title">{hasDesktopPrinterBridge() ? posText("อุปกรณ์ USB และเครื่องมือ") : posText("เครื่องพิมพ์และลิ้นชัก")}</div>
                <div className="pos-settings-tool-actions">
              {isWebUsbSupported() ? (
                <button onClick={() => void setupPrinter()} style={{ padding: "8px 14px", fontSize: 13 }}>
                  {hasDesktopPrinterBridge() ? posText("ตั้งค่าลิ้นชัก USB") : printerReady ? posText("เครื่องพิมพ์ ✓ — เปลี่ยนเครื่อง") : posText("ตั้งค่าเครื่องพิมพ์")}
                </button>
              ) : (
                !hasDesktopPrinterBridge() && <span style={{ fontSize: 13, color: "var(--posx-muted, #888)" }}>
                  {posText("เบราว์เซอร์นี้ไม่รองรับ WebUSB — จะพิมพ์ผ่านหน้าต่างพิมพ์ของเบราว์เซอร์แทน") + " "}</span>
              )}
              {/* แอป Desktop มีปุ่มพิมพ์ทดสอบของตัวเองใน ReceiptPrinterSettings แล้ว */}
              {!hasDesktopPrinterBridge() && (
                <button onClick={() => void printTestPage()} style={{ padding: "8px 14px", fontSize: 13 }}>
                  {posText("พิมพ์ทดสอบ")}</button>
              )}
              {!hasDesktopPrinterBridge() && <PrinterTestSheet page={printerTestPage} />}
              {/* เดิมตรงนี้เป็นปุ่มเปิดลิ้นชักเปล่า ๆ ซึ่งเปิดได้โดยไม่มีบันทึกอะไรเลย —
                  เป็นรูที่ทำให้การนับปิดตากับบันทึก no-sale ไร้ความหมาย
                  ย้ายไปแท็บกะ ซึ่งบังคับเหตุผล + PIN ก่อนเปิด (8.0) */}
              {printerReady && (
                <button onClick={() => switchTab("shift")} style={{ padding: "8px 14px", fontSize: 13 }}>
                  {posText("เปิดลิ้นชัก → ไปที่แท็บกะ") + " "}</button>
              )}
              {/* จอลูกค้า (8.6) — เปิดเป็นหน้าต่างใหม่แล้วลากไปจอที่สอง
                  ใช้ BroadcastChannel จึงต้องเป็นเบราว์เซอร์เดียวกัน ไม่ใช่เครื่องอื่น */}
              {!hasDesktopCustomerDisplayBridge() && (
                <button
                  onClick={() => window.open("/pos/display", "bms-pos-display", "width=1024,height=768")}
                  style={{ padding: "8px 14px", fontSize: 13 }}
                  title={posText("เปิดหน้าต่างสำหรับจอที่หันไปทางลูกค้า")}
                >
                  {posText("เปิดจอลูกค้า") + " "}</button>
              )}
              <button
                onClick={() => window.open("/pos/manual", "bms-pos-manual", "width=980,height=900")}
                style={{ padding: "8px 14px", fontSize: 13 }}
                title={posText("เปิดคู่มือแคชเชียร์ในแท็บใหม่")}
              >
                {posText("เปิดคู่มือแคชเชียร์") + " "}</button>
              <button onClick={() => void loadLastReceiptFromServer()} style={{ padding: "8px 14px", fontSize: 13 }}>
                {posText("โหลดบิลล่าสุดจากเซิร์ฟเวอร์") + " "}</button>
              {receipt && (
                <button onClick={() => setReceiptModalOpen(true)} style={{ padding: "8px 14px", fontSize: 13 }}>
                  {posText("ดูใบเสร็จล่าสุด") + " "}</button>
              )}
                </div>
              </div>
            </div>
          </section>

          <section className="pos-settings-section">
            <header className="pos-settings-section-head">
              <div><h2>{posText("เครื่องนี้")}</h2><p>{posText("ผู้ขาย สาขา และข้อมูลการจับคู่ของเครื่อง")}</p></div>
            </header>
            <div className="pos-settings-card pos-settings-device-card">
              <div className="pos-settings-device-grid">
                <div>
                  <div className="pos-settings-row-title">{posText("ผู้ขายที่เครื่องนี้")}</div>
                  {/* ช่องจริงอยู่แถบบนช่องเดียว — มีสองที่แล้วสับสนว่าต้องกรอกอันไหน */}
                  <div className="pos-settings-device-value">
                    {currentCashierName ? posText("กำลังขายในชื่อ {v0}", { v0: currentCashierName }) : posText("ยังไม่ได้เลือกผู้ขาย")}
                    {currentCashierName && !pin ? posText(" · ยังไม่ใส่ PIN") : ""}
                  </div>
                  <div className="pos-settings-row-note">{posText("เปลี่ยนผู้ขายและใส่ PIN ได้ที่แถบด้านบน")}</div>
                </div>
                <div>
                  <div className="pos-settings-row-title">{posText("ข้อมูลเครื่องขาย")}</div>
                  <div className="pos-settings-device-value">
                    <div>{session?.location?.name ?? "—"} {" " + posText("· สาขา") + " "}{session?.location?.branchCode ?? "—"}</div>
                    <div>{session?.device.code}{session?.device.registeredPosNo ? ` · POS#${session.device.registeredPosNo}` : ""}</div>
                  </div>
                </div>
              </div>
              <div className="pos-settings-device-foot">
                <div className="pos-settings-info-note"><InfoCircleOutlined /><span>{posText("PIN เก็บในหน่วยความจำเท่านั้น รีเฟรชหน้าแล้วต้องใส่ใหม่")}</span></div>
                <button onClick={unpair} className="pos-settings-unpair">{posText("เลิกจับคู่เครื่องนี้")}</button>
              </div>
            </div>
          </section>
        </div>
      )}

      {tab === "sell" && (<>
          {session?.businessArchetype === "food_beverage" && token && <RetailKioskPanel
            token={token} cashierUserId={cashierId} cashierPin={pin} />}
          {pickupQueueActive && token && (
            <PickupQueueStrip token={token} cashierUserId={cashierId} cashierPin={pin} refreshKey={pickupQueueRefresh} />
          )}
          {/* บิลที่พักไว้ (7.97) — โผล่เฉพาะตอนมีจริง ไม่กินที่ตอนไม่มี
              แถวเดียวต่อบิล กดที่ชื่อ = เรียกกลับ ปุ่ม ✕ = ทิ้ง */}
          {parked.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 10 }}>
              <div style={{ fontSize: 12, color: "var(--pos-muted)" }}>{posText("บิลที่พักไว้ (")}{parked.length})</div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {parked.map((row) => (
                  <div key={row.id} style={{
                    display: "flex", alignItems: "center", gap: 6,
                    border: "1px solid var(--pos-line)", borderRadius: 8, padding: "4px 6px 4px 10px",
                    opacity: row.pharmacyReview && !row.pharmacyReview.canResume ? 0.8 : 1,
                  }}>
                    <button
                      type="button"
                      onClick={() => void doResumeParked(row.id)}
                      disabled={Boolean(row.pharmacyReview && !row.pharmacyReview.canResume)}
                      title={
                        row.pharmacyReview && !row.pharmacyReview.canResume
                          ? pharmacyReviewBlockedResumeMessage(row.pharmacyReview.caseCode, row.pharmacyReview.status, posText)
                          : undefined
                      }
                      style={{
                        background: "none",
                        border: "none",
                        padding: 0,
                        fontSize: 13,
                        cursor: row.pharmacyReview && !row.pharmacyReview.canResume ? "not-allowed" : "pointer",
                        color: "inherit",
                      }}
                    >
                      {row.label} · {row.itemCount} {" " + posText("ชิ้น · ฿")}{baht(row.subtotalHint)}
                      {row.pharmacyReview ? posText(" · เคส {v0} · {v1}", { v0: row.pharmacyReview.caseCode, v1: pharmacyReviewStatusLabel(row.pharmacyReview.status, posText) }) : ""}
                    </button>
                    <button
                      type="button"
                      aria-label={posText("ทิ้งบิลพัก {v0}", { v0: row.label })}
                      onClick={() => void doDropParked(row.id)}
                      className="pos-btn-ghost"
                      style={{ padding: "2px 8px" }}
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
          {/* ช่องเดียวจบ: เดิมมี "ยิงบาร์โค้ด" กับ "ค้นชื่อสินค้า" แยกกัน ซึ่งทับกัน
              ตั้งแต่ช่องยิงรับ SKU ได้ด้วย — พนักงานใหม่ลังเลว่าพิมพ์ช่องไหน
              ตอนนี้: พิมพ์ไปก็ค้นชื่อให้ไปด้วย · Enter = ตีความเป็นบาร์โค้ด/รหัสตรง ๆ */}
          <div className="pos-scan">
          <ScanBarcodeIcon />
          <PosProductSearchInput
            ref={scanRef}
            lookupMode={lookupMode}
            onQueryChange={setSearchTerm}
            onSubmit={submitManualScan}
          />
          {session?.device.scanner.mode === "PREFIX" && (
            <span className="pos-scan-shortcut" aria-label={posText("คีย์เริ่มสแกน {v0}", { v0: session.device.scanner.prefixKey })}>
              {session.device.scanner.prefixKey}
            </span>
          )}
          {/* โหมดเทส — ไม่มีเครื่องสแกนจริงก็ยังทดสอบขายได้ด้วยกล้องมือถือ
              โผล่เฉพาะเบราว์เซอร์ที่รองรับจริง (เช็คหลัง mount ใน cameraScan.ts)
              ไอคอนล้วนทรงกลม: แยกจากกรอบสี่เหลี่ยมของช่องยิงให้อ่านเป็นปุ่มคนละหน้าที่
              จุดส้มมุมบน = ยังเป็นของทดลอง (ส้ม = ต้องดู ตามสีสื่อความหมายของจอนี้) */}
          {cameraSupported && (
            <button
              type="button"
              onClick={() => {
                setCameraError("");
                setCameraModalOpen(true);
              }}
              title={posText("สแกนด้วยกล้องมือถือ (โหมดเทส)")}
              aria-label={posText("สแกนด้วยกล้องมือถือ (โหมดเทส)")}
              className="pos-cam-btn"
            >
              <span aria-hidden="true" className="pos-cam-dot" />
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M4 8h3l1.5-2h7L17 8h3a1 1 0 011 1v9a1 1 0 01-1 1H4a1 1 0 01-1-1V9a1 1 0 011-1z" />
                <circle cx="12" cy="13" r="3.2" />
              </svg>
            </button>
          )}
          </div>
          {variantSelection && (
            <div
              role="group"
              aria-label={posText("เลือกไซซ์ {v0}", { v0: variantSelection.productName })}
              style={{
                marginTop: 8,
                border: "1px solid var(--posx-warn-line, #d97706)",
                borderRadius: 10,
                background: "var(--posx-soft, #fffaf0)",
                padding: "10px 12px",
              }}
            >
              <div style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
                <ProductThumb
                  url={variantSelection.imageUrl}
                  alt={variantSelection.productName}
                  onPreview={(url) => setImagePreview({ url, label: variantSelection.productName })}
                />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 14, fontWeight: 600 }}>{variantSelection.productName}</div>
                  <div style={{ fontSize: 12, color: "var(--posx-muted, #666)" }}>
                    {variantSelection.sku} {" " + posText("· รหัสนี้ใช้ร่วมกันหลายไซซ์ กรุณาเลือกไซซ์ที่ลูกค้าถือ") + " "}</div>
                </div>
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 10 }}>
                {variantSelection.variants.map((variant) => {
                  const disabled = variant.stockTracked && variant.available <= 0;
                  return (
                    <button
                      type="button"
                      key={`${variantSelection.sku}-${variant.size}`}
                      disabled={disabled}
                      onClick={() => {
                        enqueueScan(variantSelection.sku, "manual", variant.size);
                        setVariantSelection(null);
                        setNotice(null);
                      }}
                      style={{
                        padding: "6px 10px",
                        borderRadius: 999,
                        border: "1px solid var(--posx-line, #d9d9d9)",
                        background: "var(--posx-surface, #fff)",
                        cursor: disabled ? "not-allowed" : "pointer",
                        opacity: disabled ? 0.5 : 1,
                      }}
                    >
                      {variant.size} · ฿{baht(variant.price)}
                      {variant.stockTracked ? ` · ${disabled ? posText("หมด") : posText("เหลือ {v0}", { v0: variant.available })}` : ""}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {(searching || searchResults.length > 0 || searchTerm.trim().length >= 2) && (
            <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 6 }}>
              {searching && <div style={{ fontSize: 12, color: "var(--posx-muted, #666)" }}>{posText("กำลังค้นสินค้า…")}</div>}
              {!searching && searchResults.length === 0 && searchTerm.trim().length >= 2 && (
                <div style={{ fontSize: 12, color: "var(--posx-muted, #999)" }}>{posText("ไม่พบสินค้าที่พร้อมขายจากคำค้นนี้")}</div>
              )}
              {searchResults.map((item) => {
                const choices = posSearchChoices(item);
                return (
                <button
                  key={item.sku}
                  disabled={choices.soldOutToday}
                  onClick={() => {
                    if (choices.rowPick) {
                      enqueueScan(item.sku, "manual", choices.rowPick.size);
                      scanRef.current?.clear();
                      setSearchTerm("");
                      setSearchResults([]);
                    }
                  }}
                  style={{
                    border: "1px solid var(--posx-line, #eee)",
                    borderRadius: 8,
                    background: "var(--posx-soft, #fafafa)",
                    padding: "10px 12px",
                    textAlign: "left",
                    opacity: choices.soldOutToday ? 0.6 : 1,
                  }}
                >
                  <div style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
                    <ProductThumb
                      url={item.imageUrl}
                      alt={item.name}
                      onPreview={(url) => setImagePreview({ url, label: item.name })}
                    />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 14, fontWeight: 500 }}>{item.name}</div>
                      <div style={{ fontSize: 12, color: "var(--posx-muted, #666)" }}>
                        {item.sku} · ฿{baht(item.price)}
                        {choices.soldOutToday
                          ? ` · ${posText("หมดวันนี้")}`
                          : choices.stockTracked
                            ? ` ${posText("· เหลือ")} ${item.availableTotal}`
                            : ` · ${posText("พร้อมขาย")}`}
                        {choices.stockTracked && !choices.soldOutToday && item.availableSizes.length > 0
                          ? ` · ${item.availableSizes.map((v) => `${v.size}:${v.available}`).join(" / ")}`
                          : ""}
                      </div>
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
                    {choices.sizes.map((variant) => (
                      <span
                        key={`${item.sku}-${variant.size}`}
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          enqueueScan(item.sku, "manual", variant.size);
                          scanRef.current?.clear();
                          setSearchTerm("");
                          setSearchResults([]);
                        }}
                        style={{
                          padding: "4px 8px",
                          borderRadius: 999,
                          border: "1px solid var(--posx-line, #d9d9d9)",
                          fontSize: 12,
                          background: "var(--posx-surface, #fff)",
                          cursor: "pointer",
                        }}
                      >
                        {variant.size}{choices.stockTracked ? ` (${variant.available})` : ""}
                      </span>
                    ))}
                  </div>
                </button>
                );
              })}
            </div>
          )}
          <div className="pos-sale-basket-head">
            <div>
              <div className="pos-sale-basket-title">{posText("รายการขาย")}</div>
              <div className="pos-sale-basket-meta">
                {cart.length === 0 && openItems.length === 0
                  ? (boardGameCheckout ? posText("บิลเวลาเล่น {v0}", { v0: boardGameCheckout.tableName }) : posText("ยังไม่มีรายการ"))
                  : posText("{v0} รายการ · {v1} ชิ้น", { v0: cart.length + openItems.length, v1: itemCount })}
                {session?.device.registeredPosNo ? ` · POS#${session.device.registeredPosNo}` : ""}
              </div>
            </div>
            <div className="pos-sale-basket-actions">
              <button
                type="button"
                disabled={hasPendingOrderWrite || (cart.length === 0 && openItems.length === 0)}
                onClick={() => setParkOpen(true)}
              >
                <svg className="pos-sale-action-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <rect x="6" y="4" width="4" height="16" rx="1" />
                  <rect x="14" y="4" width="4" height="16" rx="1" />
                </svg>
                <span>{posText("พักบิล")}</span>
                <kbd>F2</kbd>
              </button>
              <button
                type="button"
                aria-pressed={lookupMode}
                onClick={() => { setLookupMode((v) => !v); setLookup(null); scanRef.current?.focus(); }}
              >
                <svg className="pos-sale-action-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M4 8l8-4 8 4-8 4z" />
                  <path d="M4 8v8l8 4 8-4V8M12 12v8" />
                </svg>
                <span>{lookupMode ? posText("ออกจากโหมดเช็คของ") : posText("เช็คของ")}</span>
                <kbd>F5</kbd>
              </button>
            </div>
          </div>

          {lookup && (
            <div style={{ marginTop: 10, border: "1px solid var(--posx-warn-line, #ffe58f)", background: "var(--posx-warn-bg, #fffbe6)", borderRadius: 8, padding: 12 }}>
              <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
                <ProductThumb
                  url={lookup.imageUrl}
                  alt={lookup.productName}
                  size={64}
                  onPreview={(url) => setImagePreview({ url, label: lookup.productName })}
                />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 15, fontWeight: 500 }}>{lookup.productName}</div>
                  <div style={{ fontSize: 13, color: "var(--posx-muted, #666)", marginTop: 2 }}>
                    {lookup.sku}
                    {lookup.size && lookup.size !== "-" ? posText(" · ไซซ์ {v0}", { v0: lookup.size }) : ""} · {lookup.unitName}
                  </div>
                  <div style={{ marginTop: 8, display: "flex", gap: 20, alignItems: "baseline" }}>
                    <span style={{ fontSize: 20, fontWeight: 500 }}>฿{baht(lookup.packPrice)}</span>
                    <span style={{ fontSize: 15, color: lookup.stockTracked === false || lookup.available > 0 ? "var(--posx-ok-text, #237804)" : "var(--posx-danger-text, #a8071a)" }}>
                      {lookup.stockTracked === false ? posText("พร้อมขาย") : lookup.available > 0 ? posText("เหลือ {v0}", { v0: lookup.available }) : posText("หมด")}
                    </span>
                  </div>
                </div>
              </div>
              <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                {(lookup.stockTracked === false || lookup.available > 0) && (
                  <button
                    onClick={() => {
                      chooseModifiers(lookup);
                      setLookup(null);
                      setLookupMode(false);
                      scanRef.current?.focus();
                    }}
                    style={{ padding: "8px 16px" }}
                  >
                    {posText("เพิ่มลงตะกร้า") + " "}</button>
                )}
                <button onClick={() => setLookup(null)} style={{ padding: "8px 16px" }}>{posText("ปิด")}</button>
              </div>
            </div>
          )}
          <div className="pos-sale-lines">
            <GiftPromotionSummary lines={cart.map((line) => ({ ...line, qty: line.packQty }))} onAdd={(sku, size) => enqueueScan(sku, "manual", size)} />
            {(cart.length > 0 || openItems.length > 0) && (
              <div className="pos-sale-line-header" aria-hidden="true">
                <span>{posText("สินค้า")}</span>
                <span>{posText("ราคา")}</span>
                <span>{posText("จำนวน")}</span>
                <span>{posText("รวม")}</span>
              </div>
            )}
            {cart.map((l) => (
              <div key={l.key} className="pos-line-item">
                <div className="pos-line-product">
                  <ProductThumb
                    url={l.imageUrl}
                    alt={l.receiptName}
                    size={52}
                    onPreview={(url) => setImagePreview({ url, label: l.receiptName })}
                  />
                  <div className="pos-line-product-copy">
                  <div className="pos-line-name">
                    <span>{l.receiptName}</span>
                    {/* ไซซ์ต้องเห็นเสมอ: สินค้าตัวเดียวกันคนละไซซ์ (10 เม็ด / 100 เม็ด)
                        เคยแสดงเหมือนกันทุกอย่างจนดูเป็นรายการซ้ำ และหยิบผิดขวดได้ */}
                    {l.size && l.size !== "-" && (
                      /* ไซซ์สลับสีตาม sku+size ให้สองไซซ์ของยาตัวเดียวกันไม่ซ้ำสี */
                      <span className={`pos-badge${l.size.length % 2 === 0 ? " pos-badge--alt" : ""}`}>
                        {l.size}
                      </span>
                    )}
                  </div>
                  <div className="pos-line-meta">
                    {promoBySku.has(variantPricingKey(l.sku, l.size)) && l.baseQty <= 1 ? (
                    <>
                      {posText("โปรโมชัน ·") + " "}{promoBySku.get(variantPricingKey(l.sku, l.size))!.freeQty > 0
                        ? posText("ได้ฟรี {v0} {v1}", { v0: promoBySku.get(variantPricingKey(l.sku, l.size))!.freeQty, v1: l.unitName })
                        : posText("ประหยัด ฿{v0}", { v0: baht(promoBySku.get(variantPricingKey(l.sku, l.size))!.saved) })}
                      {promoBySku.get(variantPricingKey(l.sku, l.size))!.saved === 0 && posText(" (ยังไม่ครบเงื่อนไข)")}
                    </>
                  ) : tierPriceByKey.has(l.key) ? (
                      <>
                        <span style={{ textDecoration: "line-through", opacity: 0.6 }}>฿{baht(cartLineCharge(l, undefined).unitPrice)}</span>{" "}
                        ฿{baht(cartLineCharge(l, tierPriceByKey.get(l.key)).unitPrice)} × {cartLineCharge(l, undefined).chargedQty} {l.unitName} {" " + posText("· ราคาส่ง") + " "}</>
                    ) : (
                      <>฿{baht(cartLineCharge(l, undefined).unitPrice)} × {cartLineCharge(l, undefined).chargedQty} {l.unitName}{l.stockTracked === false ? "" : ` ${posText("· เหลือ")} ${l.available}`}</>
                    )}
                  </div>
                  {(l.modifierCodes?.length ?? 0) > 0 && (
                    <div style={{ marginTop: 4, color: "var(--posx-ok-text, #176b52)", fontSize: 12, fontWeight: 600 }}>
                      {posText("ตัวเลือก:") + " "}{l.modifierCodes!.map((code) =>
                        l.modifiers?.find((modifier) => modifier.code === code)?.name ?? code
                      ).join(" · ")}
                    </div>
                  )}
                  {/* เลขเครื่อง (8.3) — กางเฉพาะสินค้าที่เปิดโหมดนี้
                      หนึ่งช่องต่อหนึ่งชิ้น เพราะพนักงานยิงกล่องทีละใบ ไม่ใช่พิมพ์รวมกัน
                      ช่องที่ยังว่างเห็นได้ทันทีว่าเหลืออีกกี่กล่องต้องยิง */}
                  {l.serialTracked && (
                    <div style={{ marginTop: 6, display: "flex", flexDirection: "column", gap: 4 }}>
                      <div style={{ fontSize: 11, color: "var(--pos-muted)", display: "flex", alignItems: "center" }}>
                        {posText("เลขเครื่องของสินค้าทุกชิ้น") + " "}<PosHelp title={posText("เลขเครื่อง / Serial")}>
                          {posText("ต้องกรอกให้ครบหนึ่งเลขต่อหนึ่งชิ้น เลขเดิมที่เคยขายแล้วหรือเลขซ้ำในบิลเดียวกันจะถูกปฏิเสธ") + " "}</PosHelp>
                      </div>
                      {Array.from({ length: l.packQty * l.baseQty }).map((_, i) => (
                        <input
                          key={i}
                          value={l.serials?.[i] ?? ""}
                          onChange={(e) => {
                            const value = e.target.value.trim();
                            setCart((cur) => cur.map((row) => {
                              if (row.key !== l.key) return row;
                              const next = [...(row.serials ?? [])];
                              next[i] = value;
                              return { ...row, serials: next };
                            }));
                          }}
                          placeholder={posText("เลขเครื่องชิ้นที่ {v0}", { v0: i + 1 })}
                          style={{ padding: "6px 8px", fontSize: 12 }}
                        />
                      ))}
                    </div>
                  )}
                  </div>
                </div>
                <div className="pos-line-unit-price">
                  ฿{baht(cartLineCharge(l, tierPriceByKey.get(l.key)).unitPrice)}
                </div>
                <div className="pos-qty">
                  <button onClick={() => changeQty(l.key, -1)} aria-label={posText("ลดจำนวน")}>−</button>
                  <span className="pos-qty-value">{l.packQty}</span>
                  <button onClick={() => changeQty(l.key, 1)} aria-label={posText("เพิ่มจำนวน")}>+</button>
                </div>
                <div className="pos-line-amount">
                  {/* โปรแสดงยอดรวมครั้งเดียวต่อ SKU+ไซซ์ */}
                  {promoBySku.has(variantPricingKey(l.sku, l.size)) && l.baseQty <= 1
                    ? (cart.findIndex((x) => x.sku === l.sku && x.size === l.size) === cart.indexOf(l)
                        ? `฿${baht(promoBySku.get(variantPricingKey(l.sku, l.size))!.amount)}`
                        : "—")
                    : `฿${baht(cartLineCharge(l, tierPriceByKey.get(l.key)).amount)}`}
                </div>
              </div>
            ))}
            {openItems.map((item, index) => (
              <div key={`open-${index}`} className="pos-line-item">
                <div className="pos-line-product">
                  <div className="pos-line-product-copy">
                    <div className="pos-line-name">
                      <span>{item.label.trim() || posText("สินค้าชั่วคราว")}</span>
                    </div>
                    <div className="pos-line-meta">{posText("สินค้าชั่วคราว · ไม่ตัดสต็อก")}</div>
                  </div>
                </div>
                <div className="pos-line-unit-price">฿{baht(Number(item.unitAmount) || 0)}</div>
                <div className="pos-qty"><span className="pos-qty-value">{item.qty || "?"}</span></div>
                <div className="pos-line-amount">฿{baht((Number(item.qty) || 0) * (Number(item.unitAmount) || 0))}</div>
              </div>
            ))}
            {cart.length === 0 && openItems.length === 0 && !boardGameCheckout && (
              <div className="pos-sale-empty" role="status">
                <span className="pos-sale-empty-icon" aria-hidden="true">▣</span>
                <strong>{openItems.length ? posText("สินค้าชั่วคราวในบิล") : posText("ยังไม่มีสินค้าในบิล")}</strong>
                <span>{posText("ยิงบาร์โค้ดหรือค้นหาสินค้าเพื่อเริ่มขาย")}</span>
              </div>
            )}
          </div>
      </>)}

        </section>

        {tab === "sell" && (
        <section className="pos-card pos-pane pos-sale-checkout" style={{ display: "flex", flexDirection: "column" }}>
          <div className="pos-sale-totalbar">
              <div className="pos-total-row">
                <span className="pos-sale-total-label">{posText("ยอดชำระ ·") + " "}{itemCount} {" " + posText("ชิ้น")}</span>
                <span className="pos-total-value">฿{baht(amountDue)}</span>
              </div>
              <div className="pos-sale-summary">
                <div><span>{posText("ยอดสินค้า")}</span><strong>฿{baht(total)}</strong></div>
                {extraTotal > 0 && <div><span>{posText("ค่าบริการเพิ่มเติม")}</span><strong>฿{baht(extraTotal)}</strong></div>}
                {openItemTotal > 0 && <div><span>{posText("สินค้าชั่วคราว · ไม่ตัดสต็อก")}</span><strong>฿{baht(openItemTotal)}</strong></div>}
                {boardGameCheckout && <div><span>{posText("ค่าเล่นบอร์ดเกม")}</span><strong>฿{baht(boardGameCheckout.totalDue)}</strong></div>}
                <div><span>{posText("ส่วนลด")}</span><strong>−฿{baht(discountTotal)}</strong></div>
                <div className="pos-sale-summary-total"><span>{posText("ยอดสุทธิ")}</span><strong>฿{baht(amountDue)}</strong></div>
              </div>
          </div>
          <div className={tab === "sell" ? "pos-sale-checkout-scroll" : undefined}>
          <div className="pos-total pos-sale-adjustments">
            <div className="pos-total-row">
              <span style={{ fontSize: 13, color: "var(--pos-muted)" }}>{posText("ยอดชำระ ·") + " "}{itemCount} {" " + posText("ชิ้น")}</span>
              <span className="pos-total-value">฿{baht(amountDue)}</span>
            </div>
            <div className="pos-sale-summary">
              <div><span>{posText("ยอดสินค้า")}</span><strong>฿{baht(total)}</strong></div>
              {extraTotal > 0 && <div><span>{posText("ค่าบริการเพิ่มเติม")}</span><strong>฿{baht(extraTotal)}</strong></div>}
              {openItemTotal > 0 && <div><span>{posText("สินค้าชั่วคราว · ไม่ตัดสต็อก")}</span><strong>฿{baht(openItemTotal)}</strong></div>}
              <div><span>{posText("ส่วนลด")}</span><strong>−฿{baht(discountTotal)}</strong></div>
              <div className="pos-sale-summary-total"><span>{posText("ยอดสุทธิ")}</span><strong>฿{baht(amountDue)}</strong></div>
            </div>
            {/* ค่าบริการต้องเห็นแยกบรรทัด ไม่ใช่กลืนไปในยอดรวม — ลูกค้าถามได้ว่าคิดอะไรเพิ่ม */}
            {extraTotal > 0 && (
              <div className="pos-total-break" style={{ borderTop: "1px solid var(--pos-line)", paddingTop: 7, marginTop: 8 }}>
                {extraLines
                  .filter((x) => x.label.trim() && Number(x.unitAmount) > 0)
                  .map((x, i) => (
                    <div key={i}>{x.label.trim()} +฿{baht(Number(x.unitAmount))}</div>
                  ))}
              </div>
            )}
            {openItems.length > 0 && (
              <div className="pos-total-break" style={{ borderTop: "1px solid var(--pos-line)", paddingTop: 7, marginTop: 8 }}>
                {openItems.map((item, index) => (
                  <div key={index}>{item.label.trim() || posText("สินค้าชั่วคราว")} × {item.qty || "?"} · ฿{baht(Number(item.unitAmount) || 0)}</div>
                ))}
              </div>
            )}
            {boardGameCheckout && (
              <div className="pos-total-break" style={{ borderTop: "1px solid var(--pos-line)", paddingTop: 7, marginTop: 8 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                  <span>
                    {posText("ค่าเล่นบอร์ดเกม ·") + " "}{boardGameCheckout.tableName}
                    {boardGameCheckout.sessionGroupCount > 1 ? posText(" กลุ่ม {v0}", { v0: boardGameCheckout.groupNo }) : ""}
                  </span>
                  <b>฿{baht(boardGameCheckout.totalDue)}</b>
                </div>
                <span style={{ color: "var(--pos-muted)", fontSize: 12 }}>
                  {boardGameCheckout.chargeLineCount} {" " + posText("คน · ปิดเวลา") + " "}{new Date(boardGameCheckout.endedAt).toLocaleTimeString(posText.locale, { hour: "2-digit", minute: "2-digit" })}
                  {boardGameCheckout.tabItemCount > 0
                    ? posText(" · ของที่สั่งไว้ {v0} รายการ ฿{v1} (รวมให้ตอนเก็บเงิน)", { v0: boardGameCheckout.tabItemCount, v1: baht(boardGameCheckout.tabAmount) })
                    : ""}
                </span>
                {/* `9.92`: ค่าเล่นที่ถูกกว่าที่ลูกค้าคาดต้องมีบรรทัดอธิบาย ไม่งั้นแคชเชียร์ตอบไม่ได้ว่าหายไปไหน */}
                {(boardGameCheckout.passCoveredAmount ?? 0) > 0 && (
                  <span style={{ color: "var(--pos-muted)", fontSize: 12, display: "block" }}>
                    {posText("แพ็กเกจสมาชิกจ่ายค่าเล่นให้แล้ว ฿")}{baht(boardGameCheckout.passCoveredAmount ?? 0)}
                  </span>
                )}
                {(boardGameCheckout.offerDiscountAmount ?? 0) > 0 && (
                  <span style={{ color: "var(--pos-money)", fontSize: 12, display: "block" }}>
                    {posText("โปรโมชัน") + " "}{boardGameCheckout.offerName ?? boardGameCheckout.offerCode ?? posText("ค่าเล่น")}
                    {posText(" ลดค่าเล่น ฿{v0}", { v0: baht(boardGameCheckout.offerDiscountAmount ?? 0) })}
                  </span>
                )}
              </div>
            )}
            {/* ส่วนลดต้องเห็นแยกบรรทัดที่จอ ลูกค้าถามได้ว่าลดจากอะไร (7.96) */}
            {discountTotal > 0 && (
              <div className="pos-total-break" style={{ borderTop: "1px solid var(--pos-line)", paddingTop: 7, marginTop: 8 }}>
                <span>{posText("ยอดสินค้าที่ร่วมส่วนลด ฿")}{baht(boardGameCheckout ? Number(memberPreview?.subtotal ?? 0) : total)}</span>
                {memberPreview?.tierDiscount ? (
                  <div>{memberPreview.tierLabel ?? posText("ส่วนลดสมาชิก")} −฿{baht(memberPreview.tierDiscount)}</div>
                ) : null}
                {memberPreview?.couponDiscount ? (
                  <div>{posText("คูปอง") + " "}{couponCode.trim().toUpperCase()} −฿{baht(memberPreview.couponDiscount)}</div>
                ) : null}
                {memberPreview?.pointsDiscount ? (
                  <div>{posText("แลก") + " "}{memberPreview.pointsUsed} {" " + posText("แต้ม −฿")}{baht(memberPreview.pointsDiscount)}</div>
                ) : null}
                {memberPreview?.manualDiscount ? (
                  <div>
                    {posText("ส่วนลดหน้าร้าน −฿")}{baht(memberPreview.manualDiscount)}
                    <span style={{ color: "var(--pos-muted)" }}> {" " + posText("· อนุมัติโดย") + " "}{approvedDiscount?.approverName ?? "—"}</span>
                  </div>
                ) : null}
                {(memberPreview?.reservationDepositApplied ?? 0) > 0 && (
                  <div>{posText("ใช้มัดจำการจอง −฿")}{baht(memberPreview!.reservationDepositApplied!)}</div>
                )}
                {memberPreview?.capped && <div style={{ color: "var(--posx-danger-text, #c9455a)" }}>{posText("ส่วนลดถูกตัดเพราะชนเพดานของร้าน")}</div>}
              </div>
            )}
            {memberPreview?.status && memberPreview.status !== "READY" && (
              <div className="pos-total-break" style={{ color: "var(--posx-danger-text, #c9455a)", borderTop: "1px solid var(--pos-line)", paddingTop: 7, marginTop: 8 }}>
                {memberPreview.reason || memberPreview.couponError || posText("ตรวจราคาบิลล่าสุดไม่สำเร็จ")}
              </div>
            )}
            {/* ปัดเศษต้องเห็นบนจอ ไม่ใช่โผล่มาเฉพาะบนใบเสร็จ — ลูกค้าถามว่าทำไมไม่ตรงป้าย */}
            {roundingDelta !== 0 && (
              <div className="pos-total-break" style={{ borderTop: "1px solid var(--pos-line)", paddingTop: 7, marginTop: 8 }}>
                <span>{posText("ยอดก่อนปัดเศษ ฿")}{baht(payableBeforeRounding)} {" " + posText("· ปัดเศษเงินสด") + " "}{roundingDelta > 0 ? "+" : "−"}฿{baht(Math.abs(roundingDelta))}</span>
              </div>
            )}
            <section className={`pos-sale-customer-discount${customerDiscountOpen ? " is-open" : ""}`}>
              <button
                type="button"
                className="pos-sale-customer-discount-toggle"
                aria-expanded={customerDiscountOpen}
                aria-controls="pos-sale-customer-discount-body"
                onClick={() => setCustomerDiscountOpen((open) => !open)}
              >
                <span className="pos-sale-customer-discount-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="9" cy="8" r="3" />
                    <path d="M3.5 18c.5-3 2.3-4.7 5.5-4.7s5 1.7 5.5 4.7" />
                    <path d="M16.5 8.5h4M18.5 6.5v4" />
                  </svg>
                </span>
                <span className="pos-sale-customer-discount-copy">
                  <strong>{posText("ลูกค้าและส่วนลด")}</strong>
                  <span>{member ? `${member.name}${member.memberNo ? ` · ${member.memberNo}` : ""}` : posText("ยังไม่เลือกลูกค้า")}</span>
                </span>
                <span className={`pos-sale-discount-chip${discountTotal > 0 ? " has-discount" : ""}`}>
                  {discountTotal > 0 ? posText("ลด ฿{v0}", { v0: baht(discountTotal) }) : posText("ไม่มีส่วนลด")}
                </span>
                <span className="pos-sale-customer-discount-action">
                  {customerDiscountOpen ? posText("ย่อ") : posText("ขยาย")}
                  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m6.5 8 3.5 3.5L13.5 8" />
                  </svg>
                </span>
              </button>
              {customerDiscountOpen && (
                <div id="pos-sale-customer-discount-body" className="pos-sale-customer-discount-body">
            <div className="pos-sale-discount-tools">
            {/* คูปอง — แยกจากแถบสมาชิกเพราะใช้ได้ทั้งลูกค้าทั่วไปและสมาชิก
                กฎของโค้ดตรวจที่ server ทั้งหมด จอไม่คิด % เอง */}
            <details
              className="pos-sale-coupon"
              open={couponOpen}
              onToggle={(event) => setCouponOpen(event.currentTarget.open)}
            >
              <summary>{posText("โค้ดส่วนลด")}</summary>
              <div className="pos-sale-coupon-body">
                <div className="pos-sale-coupon-row">
                  <input
                    placeholder={posText("กรอกโค้ดส่วนลด")}
                    value={couponCode}
                    onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                    style={{ textTransform: "uppercase" }}
                  />
                  {couponCode !== "" && (
                    <button type="button" className="pos-btn-ghost" onClick={() => setCouponCode("")}>
                      {posText("ล้าง") + " "}</button>
                  )}
                </div>
                {couponCode.trim() !== "" && memberPreview?.couponError && (
                  <span className="pos-sale-coupon-status is-error">{memberPreview.couponError}</span>
                )}
                {couponCode.trim() !== "" && !memberPreview?.couponError && (memberPreview?.couponDiscount ?? 0) > 0 && (
                  <span className="pos-sale-coupon-status is-ok">
                    {posText("ใช้โค้ดได้ −฿")}{baht(memberPreview!.couponDiscount)}
                  </span>
                )}
              </div>
            </details>
            {/* ส่วนลดหน้าร้าน — ชั้นที่ 4 ต่อจาก tier/คูปอง/แต้ม ทุกบาทต้องมีหัวหน้ากด PIN
                ปุ่มยุบไว้เพราะบิลส่วนใหญ่ไม่มีส่วนลดมือ กางเฉพาะตอนจะใช้ */}
            <div className={`pos-total-break pos-sale-manual-discount${approvedDiscount || discountOpen ? " is-open" : ""}`}>
              {(approvedDiscount || discountOpen) && <div className="pos-sale-manual-label">
                {posText("ส่วนลดหน้าร้าน") + " "}<PosHelp title={posText("ส่วนลดที่หัวหน้าอนุมัติ")}>
                  {posText("ส่วนลดนี้หักต่อจากสิทธิ์สมาชิก คูปอง และแต้ม เหตุผลกับผู้อนุมัติจะถูกบันทึกกับบิล และผู้อนุมัติต้องเป็นคนละคนกับผู้ขาย") + " "}</PosHelp>
              </div>}
              {approvedDiscount ? (
                <div style={{ display: "flex", alignItems: "center", gap: 8, width: "100%" }}>
                  <span style={{ fontSize: 12 }}>
                    {posText("ส่วนลดหน้าร้าน ฿")}{baht(approvedDiscount.amount)} · {approvedDiscount.reason}
                  </span>
                  <button
                    type="button"
                    className="pos-btn-ghost"
                    style={{ marginLeft: "auto" }}
                    onClick={clearManualDiscount}
                  >
                    {posText("เอาออก") + " "}</button>
                </div>
              ) : !discountOpen ? (
                <button
                  type="button"
                  className="pos-btn-ghost"
                  style={{ fontSize: 12 }}
                  onClick={() => { setDiscountOpen(true); setDiscountError(null); }}
                >
                  {posText("ส่วนลดหน้าร้าน") + " "}</button>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 8, width: "100%" }}>
                  <div style={{ display: "flex", gap: 8 }}>
                    <input
                      ref={discountAmountRef}
                      inputMode="decimal"
                      placeholder={posText("จำนวนเงิน")}
                      value={discountDraft}
                      onChange={(e) => setDiscountDraft(e.target.value.replace(/[^0-9.]/g, ""))}
                      style={{ width: 110 }}
                    />
                    <input
                      ref={discountReasonRef}
                      placeholder={posText("เหตุผล (บังคับและแสดงในประวัติ)")}
                      value={discountReasonDraft}
                      maxLength={200}
                      onChange={(e) => setDiscountReasonDraft(e.target.value)}
                      style={{ flex: 1, minWidth: 0 }}
                    />
                  </div>
                  <div style={{ display: "flex", gap: 8 }}>
                    {/* เฉพาะคนที่ตั้ง PIN แล้ว — คนที่ไม่มี PIN อนุมัติไม่ได้อยู่แล้วที่ server */}
                    <select
                      ref={discountApproverSelectRef}
                      value={discountApproverId}
                      onChange={(e) => setDiscountApproverId(e.target.value)}
                      style={{ flex: 1, minWidth: 0 }}
                    >
                      <ApproverOptions session={session} permission="pos.discount.approve" excludeUserId={cashierId} placeholder={posText("— ผู้อนุมัติ —")} />
                    </select>
                    <input
                      ref={discountApproverPinRef}
                      type="password"
                      inputMode="numeric"
                      placeholder={posText("PIN หัวหน้า")}
                      value={discountApproverPin}
                      onChange={(e) => setDiscountApproverPin(e.target.value.replace(/[^0-9]/g, ""))}
                      style={{ width: 110 }}
                    />
                  </div>
                  {discountError && <span style={{ fontSize: 12, color: "var(--posx-danger-text, #c9455a)" }}>{discountError}</span>}
                  <div style={{ display: "flex", gap: 8 }}>
                    <button type="button" className="pos-btn-primary" style={{ flex: 1 }} onClick={applyManualDiscount}>
                      {posText("ใช้ส่วนลด") + " "}</button>
                    <button type="button" className="pos-btn-ghost" onClick={clearManualDiscount}>
                      {posText("ยกเลิก") + " "}</button>
                  </div>
                </div>
              )}
            </div>
            </div>
            {/* แถบสมาชิก — วางบนแผงชำระเงินเพราะพนักงานถามลูกค้าตอนกำลังจะรับเงิน */}
            <div className="pos-total-break pos-sale-member">
              <div className="pos-sale-member-heading">
                <strong>{posText("ลูกค้า / สมาชิก")}</strong>
                {!member && <span>{posText("ค้นหาด้วยเบอร์โทรหรือเลขสมาชิกก่อนรับชำระ")}</span>}
              </div>
              {member ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {/* ชั้นสมาชิกเป็น badge — อ่านแวบเดียวได้ ไม่ต้องอ่านทั้งบรรทัด
                      "เอาออก" ชิดขวาด้วย margin-left:auto ไม่ใช่ space-between เพราะ
                      .pos-total-break เป็น flex อยู่แล้ว div ลูกจึงไม่กว้างเต็มแถว */}
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    {member.tier && (
                      <span
                        style={{
                          flex: "none", border: "1px solid var(--pos-line)", borderRadius: 6,
                          padding: "2px 8px", fontSize: 12, color: "var(--pos-muted)",
                        }}
                      >
                        {member.tier.name}
                      </span>
                    )}
                    <strong style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {member.name}
                    </strong>
                    {member.memberNo && (
                      <span style={{ flex: "none", fontSize: 12, color: "var(--pos-muted)" }}>{member.memberNo}</span>
                    )}
                    <button
                      type="button"
                      onClick={clearMember}
                      style={{
                        marginLeft: "auto", flex: "none", background: "none", border: "none",
                        borderBottom: "1px solid var(--pos-line)", color: "var(--pos-muted)",
                        fontSize: 12, padding: "2px 0", cursor: "pointer",
                      }}
                    >
                      {posText("เอาออก") + " "}</button>
                  </div>

                  {/* แต้มที่บิลนี้จะได้ ต้องเห็น "ก่อนรับเงิน" ไม่ใช่ไปรู้ตอนใบเสร็จออกจาก
                      เครื่องพิมพ์ · server เป็นคนคิดและเป็นคนบอกเหตุผลเมื่อได้ 0 จอไม่เดาเอง */}
                  {!openItems.length && memberPreview?.pointsWillEarn != null && memberPreview.status === "READY"
                    && memberPreviewAppliedKey === memberPreviewRequestKey && (
                    <span
                      style={{
                        fontSize: 12,
                        color: memberPreview.pointsWillEarn > 0 ? "var(--pos-muted)" : "var(--posx-danger-text, #c9455a)",
                      }}
                    >
                      {memberPreview.pointsWillEarn > 0
                        ? posText("บิลนี้จะได้ {v0} แต้ม", { v0: memberPreview.pointsWillEarn })
                        : earnBlockText(memberPreview.pointsEarnBlock, posText)}
                    </span>
                  )}

                  {/* โปรแกรมปิด = แลกแต้มไม่ได้เลย (composeDiscounts คืนส่วนลด 0) การโชว์
                      แผงแลกไว้จึงเป็นปุ่มที่กดแล้ว server ปฏิเสธเงียบ ๆ */}
                  {memberPreview?.loyaltyEnabled === false ? null : member.pointsUsable <= 0 ? (
                    <span style={{ fontSize: 12, color: "var(--pos-muted)" }}>
                      {posText("ยังไม่มีแต้มสะสมให้แลก") + " "}</span>
                  ) : total <= 0 ? (
                    <span style={{ fontSize: 12, color: "var(--pos-muted)" }}>
                      {posText("แต้ม") + " "}{member.pointsUsable} {" " + posText("· เพิ่มสินค้าก่อนจึงแลกได้") + " "}</span>
                  ) : !redeemOpen ? (
                    /* ปุ่มเดียวที่ต้องตัดสินใจ + บอกมูลค่าล่วงหน้า พนักงานถามลูกค้าได้เลย */
                    <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                      <span style={{ flex: 1, minWidth: 0, fontSize: 13 }}>
                        {posText("แต้ม") + " "}{member.pointsUsable}
                        {memberPreview?.loyaltyEnabled && (
                          <span style={{ color: "var(--pos-muted)" }}>
                            {posText(" = ลดได้ ฿")}
                            {baht(Math.floor(member.pointsUsable / memberPreview.redeemPointsPerUnit)
                              * memberPreview.redeemBahtPerUnit)}
                          </span>
                        )}
                      </span>
                      <button
                        type="button"
                        className="pos-btn-ghost"
                        style={{ flex: "none", padding: "9px 16px" }}
                        onClick={() => {
                          setRedeemOpen(true);
                          setPointsToRedeem(maxRedeemPoints > 0 ? String(maxRedeemPoints) : "");
                        }}
                      >
                        {posText("ใช้แต้ม") + " "}</button>
                    </div>
                  ) : (
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      {/* ปรับด้วยปุ่ม 40×40 ไม่ใช่ spinner ของ input type=number
                          ลูกศร spinner เล็กเกินกดด้วยนิ้วบนจอทัช */}
                      <button
                        type="button"
                        aria-label={posText("ลดจำนวนแต้ม")}
                        onClick={() => stepPoints(-1)}
                        style={{
                          flex: "none", width: 40, height: 40, borderRadius: 8,
                          border: "1px solid var(--pos-line)", background: "none",
                          color: "inherit", fontSize: 18, cursor: "pointer",
                        }}
                      >
                        −
                      </button>
                      <input
                        type="text"
                        inputMode="numeric"
                        aria-label={posText("จำนวนแต้มที่ต้องการแลก")}
                        value={pointsToRedeem}
                        placeholder="0"
                        onFocus={(e) => e.currentTarget.select()}
                        onChange={(e) => {
                          const digits = e.currentTarget.value.replace(/\D/g, "");
                          if (!digits) {
                            setPointsToRedeem("");
                            return;
                          }
                          const typed = Math.min(maxRedeemPoints, Number(digits));
                          setPointsToRedeem(String(typed));
                        }}
                        onBlur={normalizeTypedPoints}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") e.currentTarget.blur();
                        }}
                        aria-live="polite"
                        style={{
                          flex: "none", minWidth: 96, textAlign: "center", padding: "9px 0",
                          borderRadius: 8, border: "1px solid var(--pos-accent)",
                          background: "var(--pos-surface)", color: "inherit",
                          fontSize: 17, fontVariantNumeric: "tabular-nums",
                        }}
                      />
                      <button
                        type="button"
                        aria-label={posText("เพิ่มจำนวนแต้ม")}
                        onClick={() => stepPoints(1)}
                        style={{
                          flex: "none", width: 40, height: 40, borderRadius: 8,
                          border: "1px solid var(--pos-line)", background: "none",
                          color: "inherit", fontSize: 18, cursor: "pointer",
                        }}
                      >
                        +
                      </button>
                      <span style={{ flex: 1, minWidth: 0, fontSize: 12, color: "var(--pos-muted)" }}>
                        {posText("จาก") + " "}{member.pointsUsable} {" " + posText("แต้ม") + " "}{memberPreview?.pointsDiscount ? posText(" · ลด ฿{v0}", { v0: baht(memberPreview.pointsDiscount) }) : ""}
                        {(memberPreview?.pointsUsed ?? 0) > 0
                          ? posText(" · คงเหลือ {v0} แต้ม", { v0: Math.max(0, member.pointsUsable - memberPreview!.pointsUsed) })
                          : ""}
                      </span>
                      <button
                        type="button"
                        className="pos-btn-ghost"
                        style={{ flex: "none", padding: "9px 13px", fontSize: 13 }}
                        onClick={() => setPointsToRedeem(maxRedeemPoints > 0 ? String(maxRedeemPoints) : "")}
                      >
                        {posText("ทั้งหมด") + " "}</button>
                      <button
                        type="button"
                        onClick={() => { setRedeemOpen(false); setPointsToRedeem(""); }}
                        style={{
                          flex: "none", background: "none", border: "none",
                          borderBottom: "1px solid var(--pos-line)", color: "var(--pos-muted)",
                          fontSize: 13, padding: "2px 0", cursor: "pointer",
                        }}
                      >
                        {posText("ยกเลิก") + " "}</button>
                    </div>
                  )}

                  {member.pointsBalance < 0 && (
                    <span style={{ fontSize: 12, color: "var(--posx-danger-text, #c9455a)" }}>
                      {posText("แต้มติดลบ") + " "}{member.pointsBalance} {" " + posText("(จากการคืนสินค้า) — แต้มที่ได้ครั้งถัดไปจะกลบยอดนี้ก่อน") + " "}</span>
                  )}
                </div>
              ) : (
                /* ค้นสมาชิกอยู่ในแผงนี้ตรง ๆ ไม่ใช่ modal — พนักงานต้องเห็นยอดบิล
                   ตลอดเวลาที่คุยกับลูกค้า และการค้นเกิดขึ้นทุกบิล ต้องไม่มีขั้นเปิด/ปิด */
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <input
                      placeholder={posText("เบอร์โทร / เลขสมาชิก")}
                      value={memberQuery}
                      onChange={(e) => { setMemberQuery(e.target.value); void searchMember(e.target.value); }}
                      style={{ flex: 1, minWidth: 0 }}
                    />
                    <button
                      type="button"
                      className="pos-btn-ghost"
                      onClick={() => openEnroll(memberQuery)}
                    >
                      {posText("สมัคร") + " "}</button>
                  </div>
                  {memberSearching && <span style={{ color: "var(--pos-muted)" }}>{posText("กำลังค้น…")}</span>}
                  {memberResults.map((hit) => (
                    <button
                      key={hit.customerId}
                      type="button"
                      onClick={() => { setMember(hit); setPointsToRedeem(""); setMemberResults([]); setMemberQuery(""); }}
                      style={{
                        textAlign: "left", padding: "6px 8px", borderRadius: 8,
                        border: "1px solid var(--pos-line)", background: "transparent",
                        color: "inherit", cursor: "pointer",
                      }}
                    >
                      <strong>{hit.name}</strong>
                      {hit.tier ? ` · ${hit.tier.name}` : ""}
                      <div style={{ color: "var(--pos-muted)" }}>
                        {hit.memberNo} · {hit.phone ?? posText("ไม่มีเบอร์")} · {hit.pointsUsable} {" " + posText("แต้ม") + " "}</div>
                    </button>
                  ))}
                  {memberQuery.trim().length >= 3 && memberResults.length === 0 && !memberSearching && (
                    <span style={{ color: "var(--pos-muted)" }}>{posText("ไม่พบสมาชิก — กด “สมัคร” เพื่อเปิดสมาชิกใหม่")}</span>
                  )}
                </div>
              )}
            </div>
                </div>
              )}
            </section>
            {session?.vat.registered && (
              <div className="pos-total-break" style={{ borderTop: "1px solid var(--pos-line)", paddingTop: 7, marginTop: 8 }}>
                <span>{posText("ราคารวม VAT") + " "}{session.vat.rate}{posText("% แล้ว")}</span>
              </div>
            )}
          </div>

          {justSold && (
            <div className="pos-success" style={{ marginTop: 12 }}>
              <div className="pos-success-head">
                <span aria-hidden="true">✓</span>
                <span>{posText("ขายสำเร็จ")}{justSold.docNo ? ` · ${justSold.docNo}` : ""}</span>
              </div>
              {/* ครัวรับตั๋วไปแล้วกี่รายการ — แคชเชียร์ไม่มีทางรู้เองว่าเมนูไหนมีสูตร
                  และร้านเปิดคิวครัวไว้ไหม · ไม่มีบรรทัดนี้ = ต้องเดินไปถามครัวทุกบิล */}
              {justSold.kitchenTickets > 0 && (
                <div className="pos-success-label" style={{ marginTop: 4 }}>
                  {posText("ส่งเข้าครัวแล้ว") + " "}{justSold.kitchenTickets} {" " + posText("รายการ") + " "}</div>
              )}
              {/* เลขคิวรับของ (10.111) — แคชเชียร์ต้องบอกลูกค้าทันที จึงใหญ่กว่าบรรทัดอื่น */}
              {justSold.pickupQueueLabel && (
                <div style={{ marginTop: 6 }}>
                  <div className="pos-success-label">{posText("เลขคิวรับของ")}</div>
                  <div className="pos-success-value">{justSold.pickupQueueLabel}</div>
                </div>
              )}
              {justSold.pickupQueueError && (
                <div className="pos-success-label" style={{ marginTop: 4, color: "var(--pos-danger, #b91c1c)" }}>
                  {posText("ขายสำเร็จแล้ว แต่ออกเลขคิวไม่ได้:") + " "}{justSold.pickupQueueError}
                  {token && justSold.id && (
                    <div style={{ marginTop: 6 }}>
                      {/* บิล commit แล้ว — ขอเลขใหม่ให้บิลเดิม (server คืนเลขเดิมถ้าเคยออกไปแล้ว) */}
                      <PickupQueueRetryButton token={token} cashierUserId={cashierId} cashierPin={pin}
                        orderId={justSold.id}
                        onIssued={(label) => {
                          setJustSold((prev) => prev && prev.id === justSold.id
                            ? { ...prev, pickupQueueLabel: label, pickupQueueError: null } : prev);
                          setReceipt((prev) => prev && prev.orderId === justSold.id
                            ? { ...prev, pickupQueueLabel: label } : prev);
                          setPickupQueueRefresh((n) => n + 1);
                        }} />
                    </div>
                  )}
                </div>
              )}

              {/* จ่ายพอดี (เงินทอน 0) ต้องไม่ขึ้นเลข 0 ตัวเบ้อเร่อ — ตะกร้าเพิ่งถูกล้าง
                  ยอดข้างบนก็เป็น 0 อยู่แล้ว ทั้งจอเลยอ่านเหมือนขายไม่สำเร็จ
                  เลขใหญ่ต้องเป็นสิ่งที่แคชเชียร์ต้องทำต่อ: ทอนเท่านี้ หรือรับครบแล้ว */}
              {justSold.change != null && justSold.change > 0 ? (
                <>
                  <div className="pos-success-label">{posText("ทอนเงินให้ลูกค้า")}</div>
                  <div className="pos-success-value">฿{baht(justSold.change)}</div>
                  <div style={{ fontSize: 13, marginTop: 2 }}>{posText("ยอดบิล ฿")}{baht(justSold.total)}</div>
                </>
              ) : (
                <>
                  <div className="pos-success-label">{posText("รับเงินครบพอดี ไม่ต้องทอน")}</div>
                  <div className="pos-success-value">฿{baht(justSold.total)}</div>
                </>
              )}

              <div style={{ display: "flex", gap: 6, marginTop: 14, flexWrap: "wrap" }}>
                <ReceiptPrinterStatus />
                <button disabled={receiptPrinter.disabled} onClick={() => void printReceipt(true)} style={{ flex: 1 }}>{posText("พิมพ์ใบเสร็จ")}</button>
                <button onClick={() => setReceiptModalOpen(true)} style={{ flex: 1 }}>{posText("ดูใบเสร็จ")}</button>
                <button onClick={() => setJustSold(null)} aria-label={posText("ปิด")} style={{ width: 52 }}>✕</button>
              </div>

              <div className="pos-success-hint">{posText("ยิงสินค้าชิ้นถัดไปได้เลย — หน้าจอนี้จะหายเอง")}</div>
            </div>
          )}

          {/* วิธีจ่ายต้องเห็นตลอด — เดิมมีแต่ dropdown ที่อยู่ในฟอร์มเต็ม ซึ่งถูกซ่อน
              ตอนเป็นบิลเงินสดรายการเดียว (ค่าเริ่มต้นของทุกบิล) และปุ่มเดียวที่เปิด
              ฟอร์มนั้นได้ก็อยู่ในกล่องที่ถูกซ่อนเอง = QR/บัตร/วอลเล็ท กดไม่ถึงเลย */}
          {!justSold && payments.length === 1 && (
            <div className="pos-sale-payment-methods">
              <div className="pos-sale-payment-head">
                <span>{posText("วิธีชำระเงิน")}</span>
                <PosHelp title={posText("จ่ายหลายวิธี")} align="right">
                  {posText("แบ่งยอดบิลเป็นหลายช่องทาง เช่น เงินสดบางส่วนและบัตรส่วนที่เหลือ ยอดของทุกแถวต้องรวมกันเท่ากับยอดชำระ") + " "}</PosHelp>
              </div>
              <div className="pos-sale-method-grid">
              {METHODS(posText).map((m) => {
                const active = payments[0]?.method === m.key;
                return (
                  <button
                    key={m.key}
                    className="pos-sale-method"
                    aria-pressed={active}
                    onClick={() => {
                      setSplitMode(false);
                      updatePayment(payments[0].id, {
                        method: m.key,
                        tendered: "",
                        ref: "",
                        // เงินสดปล่อยว่างไว้ให้แป้นเงินเติมตอนกดรับเงิน
                        amount: m.key === "CASH" ? "" : amountDue > 0 ? String(amountDue) : "",
                      });
                    }}
                  >
                    <PaymentMethodIcon method={m.key} />
                    {m.label}
                  </button>
                );
              })}
              {/* ขายเชื่อ (9.30) — โผล่เฉพาะเมื่อลูกค้ามีบัญชีเครดิตที่ยังใช้ได้จริง
                  ปุ่มที่กดแล้วโดนปฏิเสธทุกครั้งแย่กว่าปุ่มที่ไม่มี */}
              {arAccount?.status === "ACTIVE" && (
                <button
                  className="pos-sale-method"
                  aria-pressed={payments[0]?.method === "CREDIT"}
                  onClick={() => {
                    setSplitMode(false);
                    updatePayment(payments[0].id, {
                      method: "CREDIT",
                      tendered: "",
                      ref: "",
                      amount: amountDue > 0 ? String(amountDue) : "",
                    });
                  }}
                >
                  {posText("ขายเชื่อ") + " "}</button>
              )}
                <button className="pos-sale-method" onClick={addPaymentRow}>
                  <span aria-hidden="true" style={{ fontSize: 17, lineHeight: 1 }}>+</span> {" " + posText("จ่ายผสม") + " "}</button>
              </div>
            </div>
          )}

          {/* ---- แผงลูกหนี้ของลูกค้าที่ผูกกับบิล (9.30) ------------------
              ต้องเห็น "ค้างอยู่เท่าไร / วงเงินเหลือเท่าไร" **ก่อน** ตัดสินใจปล่อยเชื่อ
              ไม่ใช่หลังจาก server ปฏิเสธไปแล้ว — และยอดเลยกำหนดต้องเด่นกว่ายอดรวม
              เพราะนั่นคือสัญญาณเดียวที่บอกว่าไม่ควรปล่อยเพิ่ม */}
          {!justSold && arAccount && (
            <div
              style={{
                marginTop: 12, padding: "8px 10px", borderRadius: 8, fontSize: 13,
                background: arAccount.overdueAmount > 0 ? "var(--posx-danger-bg, #fff1f0)" : "var(--posx-soft, #f6f8fa)",
                border: `1px solid ${arAccount.overdueAmount > 0 ? "var(--posx-danger-line, #ffccc7)" : "var(--posx-line, #e3e8ee)"}`,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                <span>
                  <strong>{posText("เครดิตลูกค้า")}</strong>
                  <PosHelp title={posText("ขายเชื่อและเครดิตคืนสินค้า")} align="right">
                    {posText("ขายเชื่อจะตัดสต็อกและสร้างหนี้ลูกค้า แต่ไม่เพิ่มเงินสดในลิ้นชัก เครดิตคืนสินค้าใช้หักยอดขายเชื่อก่อน แล้วจึงใช้วงเงินที่เหลือ") + " "}</PosHelp>
                  {arAccount.status !== "ACTIVE" && (
                    <span style={{ color: "var(--posx-danger-text, #cf1322)", marginInlineStart: 6 }}>
                      {arAccount.status === "ON_HOLD" ? posText("· ถูกระงับการขายเชื่อ") : posText("· ปิดบัญชีแล้ว")}
                    </span>
                  )}
                </span>
                <span>{posText("เทอม") + " "}{arAccount.termsDays} {" " + posText("วัน")}</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8, marginTop: 4, flexWrap: "wrap" }}>
                <span>
                  {arAccount.balance < 0 ? posText("ร้านค้าง") : posText("ค้างอยู่")}{" "}
                  <strong>฿{baht(Math.abs(arAccount.balance))}</strong>
                  {arAccount.openInvoiceCount > 0 ? posText(" ({v0} ใบ)", { v0: arAccount.openInvoiceCount }) : ""}
                </span>
                <span>{posText("วงเงินเหลือ") + " "}<strong>฿{baht(arAccount.creditLineAvailable)}</strong></span>
              </div>
              {arAccount.creditBalance > 0 && (
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8, marginTop: 4, flexWrap: "wrap", color: "var(--posx-ok-text, #237804)" }}>
                  <span>{posText("เครดิตคืนสินค้า ฿")}{baht(arAccount.creditBalance)}</span>
                  <span>{posText("ขายเชื่อได้รวม ฿")}{baht(arAccount.availableCredit)}</span>
                </div>
              )}
              {arAccount.overdueAmount > 0 && (
                <div style={{ marginTop: 4, color: "var(--posx-danger-text, #cf1322)", fontWeight: 500 }}>
                  {posText("เลยกำหนดชำระ ฿")}{baht(arAccount.overdueAmount)}
                </div>
              )}
              {arAccount.balance > 0 && (
                <div style={{ marginTop: 6 }}>
                  {!collectOpen ? (
                    <button onClick={() => { setCollectOpen(true); setCollectAmount(String(arAccount.balance)); }}>
                      {posText("รับชำระหนี้") + " "}</button>
                  ) : (
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                      <span style={{ fontSize: 12, display: "inline-flex", alignItems: "center" }}>
                        {posText("รับชำระหนี้") + " "}<PosHelp title={posText("รับชำระหนี้")} align="right">
                          {posText("เป็นการเก็บเงินจากหนี้เดิม ไม่ใช่การชำระตะกร้าปัจจุบัน เงินสดจะเข้าในลิ้นชักของกะนี้และระบบตัดใบค้างเก่าก่อน") + " "}</PosHelp>
                      </span>
                      <input
                        value={collectAmount}
                        onChange={(e) => setCollectAmount(e.target.value)}
                        inputMode="decimal"
                        placeholder={posText("ยอดรับ")}
                        style={{ width: 110 }}
                      />
                      <select value={collectMethod} onChange={(e) => setCollectMethod(e.target.value)}>
                        <option value="CASH">{posText("เงินสด")}</option>
                        <option value="QR">QR</option>
                        <option value="CARD">{posText("บัตร")}</option>
                        <option value="BANK_TRANSFER">{posText("โอนเงิน")}</option>
                        <option value="WALLET">{posText("วอลเล็ท")}</option>
                      </select>
                      {collectMethod !== "CASH" && (
                        <input
                          value={collectRef}
                          onChange={(e) => setCollectRef(e.target.value)}
                          placeholder={posText("เลขอ้างอิง")}
                          style={{ width: 120 }}
                        />
                      )}
                      <button onClick={() => void collectReceivable()} disabled={busy}>{posText("ยืนยันรับเงิน")}</button>
                      <button onClick={() => setCollectOpen(false)}>{posText("ยกเลิก")}</button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ผู้อนุมัติปล่อยเชื่อ — โผล่เมื่อ server บอกว่าคนขายไม่มีสิทธิ์ ar.sell
              PIN ไม่ถูกเก็บลง localStorage เหมือน PIN อื่นทุกตัว */}
          {!justSold && creditApproverOpen && (
            <div
              style={{
                marginTop: 8, padding: "8px 10px", borderRadius: 8, fontSize: 13,
                background: "var(--posx-warn-bg, #fffbe6)", border: "1px solid var(--posx-warn-line, #ffe58f)",
              }}
            >
              <div style={{ marginBottom: 6 }}>
                {posText("พนักงานคนนี้ไม่มีสิทธิ์ขายเชื่อ — ให้ผู้มีสิทธิ์กด PIN อนุมัติ") + " "}</div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <select value={creditApproverId} onChange={(e) => setCreditApproverId(e.target.value)}>
                  <ApproverOptions session={session} permission="ar.sell" placeholder={posText("เลือกผู้อนุมัติ")} />
                </select>
                <input
                  type="password"
                  value={creditApproverPin}
                  onChange={(e) => setCreditApproverPin(e.target.value)}
                  placeholder={posText("PIN ผู้อนุมัติ")}
                  style={{ width: 120 }}
                />
                <button onClick={() => setCreditApproverOpen(false)}>{posText("ปิด")}</button>
              </div>
            </div>
          )}

          {/* บิลเงินสดล้วนคือ 95% ของบิล — ให้พิมพ์ช่องเดียวจบ
              ปุ่มเงินด่วนสำคัญบนจอสัมผัส: กดทีเดียวเร็วกว่าพิมพ์ตัวเลขมาก */}
          {simpleCash && !justSold && (
            <div className="pos-sale-cash">
              <div className="pos-cash-field">
                <label htmlFor="pos-cash-input">{posText("รับเงินมา")}</label>
                <input
                  id="pos-cash-input"
                  value={payments[0]?.tendered ?? ""}
                  onChange={(e) => {
                    const v = e.target.value;
                    updatePayment(payments[0].id, { tendered: v, amount: amountDue > 0 ? String(amountDue) : "" });
                  }}
                  inputMode="decimal"
                  placeholder="0"
                />
              </div>
              <div className="pos-quick">
                <button
                  onClick={() => updatePayment(payments[0].id, { tendered: String(amountDue), amount: String(amountDue) })}
                  disabled={amountDue <= 0}
                  className="pos-exact"
                >
                  {posText("พอดี") + " "}</button>
                {[20, 50, 100, 500, 1000].map((n) => (
                  <button
                    key={n}
                    onClick={() => {
                      const cur = Number(payments[0]?.tendered) || 0;
                      const next = cur + n;
                      updatePayment(payments[0].id, { tendered: String(next), amount: amountDue > 0 ? String(amountDue) : "" });
                    }}
                  >
                    +{n}
                  </button>
                ))}
                <button
                  onClick={() => updatePayment(payments[0].id, { tendered: "" })}
                  className="pos-clear"
                >
                  {posText("ล้าง") + " "}</button>
              </div>
              {cashChangePreview != null && (
                <div className="pos-change" style={{ marginTop: 12 }}>
                  <span style={{ fontSize: 14, color: "var(--pos-muted)" }}>{posText("เงินทอน")}</span>
                  <span className="pos-change-value">฿{baht(cashChangePreview)}</span>
                </div>
              )}
            </div>
          )}

          <div style={{ marginTop: 12, display: simpleCash || justSold ? "none" : "flex", flexDirection: "column", gap: 8 }}>
            {payments.length > 1 && (
              <div style={{ fontSize: 12, color: "var(--pos-muted)", display: "flex", alignItems: "center" }}>
                {posText("แบ่งยอดชำระตามวิธีรับเงิน") + " "}<PosHelp title={posText("ยอดแบ่งชำระ")} align="right">
                  {posText("“ยอดที่แบ่งให้วิธีนี้” คือส่วนของยอดบิล ส่วน “เงินสดที่ลูกค้ายื่นมา” ใช้คำนวณเงินทอน จึงอาจเป็นคนละจำนวนกัน") + " "}</PosHelp>
              </div>
            )}
            {payments.map((payment, index) => {
              const normalized = paymentSummary.normalized[index];
              return (
                <div
                  key={payment.id}
                  style={{ border: "1px solid var(--posx-line, #eee)", borderRadius: 8, padding: 10, display: "flex", flexDirection: "column", gap: 8 }}
                >
                  {/* จ่ายวิธีเดียว: วิธีเลือกจากแถบปุ่มด้านบนแล้ว และยอดต้องเท่ายอดบิล
                      เสมอ (server ปฏิเสธถ้าไม่ตรง) — ไม่ต้องมีช่องให้พิมพ์ผิด */}
                  {payments.length === 1 ? (
                    <div style={{ fontSize: 14 }}>
                      {posText("รับด้วย") + " "}<strong>{posPaymentMethodLabel(payment.method, posText.language)}</strong>
                      {" · "}{posText("ยอด") + " "}<strong>฿{baht(amountDue)}</strong>
                    </div>
                  ) : (
                  <div className="pos-payment-row" style={{ display: "grid", gridTemplateColumns: "120px minmax(0,1fr) auto", gap: 8, alignItems: "center" }}>
                    <select
                      value={payment.method}
                      onChange={(e) => updatePayment(payment.id, { method: e.target.value, tendered: "", ref: "" })}
                      style={{ padding: 10, fontSize: 14 }}
                    >
                      {METHODS(posText).map((m) => (
                        <option key={m.key} value={m.key}>{m.label}</option>
                      ))}
                      {/* จ่ายบางส่วน ค้างบางส่วน (9.30) — เป็นเรื่องปกติของร้านค้าส่ง
                          และเป็นเหตุผลหนึ่งที่ขายเชื่อทำเป็น "วิธีชำระเงิน" ไม่ใช่บิลค้าง */}
                      {arAccount?.status === "ACTIVE" && <option value="CREDIT">{posText("ขายเชื่อ")}</option>}
                    </select>
                    <input
                      value={payment.amount}
                      onChange={(e) => updatePaymentAmount(payment.id, e.target.value)}
                      inputMode="decimal"
                      placeholder={posText("ยอดที่แบ่งให้วิธีนี้")}
                      aria-label={posText("ยอดที่แบ่งให้ {v0}", { v0: posPaymentMethodLabel(payment.method, posText.language) })}
                      style={{ width: "100%", padding: 10, fontSize: 14 }}
                    />
                    <button
                      onClick={() => removePaymentRow(payment.id)}
                      disabled={payments.length <= 1}
                      style={{ padding: "10px 12px", fontSize: 12 }}
                    >
                      {posText("ลบ") + " "}</button>
                  </div>
                  )}
                  {payment.method === "CASH" ? (
                    <div>
                      <input
                        value={payment.tendered}
                        onChange={(e) => updatePayment(payment.id, { tendered: e.target.value })}
                        inputMode="decimal"
                        placeholder={posText("เงินสดที่ลูกค้ายื่นมา")}
                        style={{ width: "100%", padding: 10, fontSize: 14 }}
                      />
                      {normalized?.numericTendered > 0 && (
                        <div style={{ marginTop: 6, fontSize: 13, color: "var(--posx-ink2, #444)" }}>
                          {posText("เงินทอนรายการนี้") + " "}<strong>฿{baht(normalized.numericChange)}</strong>
                        </div>
                      )}
                    </div>
                  ) : (
                    <input
                      value={payment.ref}
                      onChange={(e) => updatePayment(payment.id, { ref: e.target.value })}
                      placeholder={posText("เลขอ้างอิง / approval code (ถ้ามี)")}
                      style={{ width: "100%", padding: 10, fontSize: 14 }}
                    />
                  )}
                </div>
              );
            })}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              {/* ตอนมีวิธีเดียว ปุ่มนี้ซ้ำกับ "+ จ่ายผสม" บนแถบด้านบนแล้ว */}
              {payments.length > 1 && (
                <button onClick={addPaymentRow} style={{ padding: "8px 12px", fontSize: 13 }}>
                  {posText("+ เพิ่มวิธีจ่าย") + " "}</button>
              )}
              <div style={{ fontSize: 13, textAlign: "right", color: paymentSummary.remaining === 0 ? "var(--posx-ok-text, #1e4620)" : "var(--posx-warn-text, #8a6100)" }}>
                {posText("รับแล้ว ฿")}{baht(paymentSummary.paid)} ·
                {paymentSummary.remaining > 0
                  ? posText(" คงเหลือ ฿{v0}", { v0: baht(paymentSummary.remaining) })
                  : paymentSummary.remaining < 0
                    ? posText(" เกิน ฿{v0}", { v0: baht(Math.abs(paymentSummary.remaining)) })
                    : posText(" ครบพอดี")}
              </div>
            </div>
          </div>

          {pharmacyReviewLink && (
            <PosDismissibleAlert style={{
              marginTop: 10,
              padding: "10px 12px",
              borderRadius: 10,
              border: "1px solid var(--posx-info-line, #cfe6ff)",
              background: pharmacyReviewLink.status === "APPROVED" ? "var(--posx-ok-bg, #eef8ee)" : "var(--posx-soft, #f5f9ff)",
              fontSize: 13,
              color: "var(--posx-ink2, #234)",
              lineHeight: 1.5,
            }}>
              {posText("เคสเภสัช") + " "}{pharmacyReviewLink.caseCode} · {pharmacyReviewStatusLabel(pharmacyReviewLink.status, posText)}
              {pharmacyReviewLink.requiresSafetyCheck ? posText(" · ต้องซักประวัติก่อนขาย") : ""}

              {/* แนบหลักฐาน — ไม่บังคับ ตามที่ตกลงว่าให้เภสัชกรเป็นคนตัดสิน
                  แนบแล้วไม่แสดงย้อนหลังที่เครื่องขายโดยตั้งใจ (ไม่มีสิทธิ์อ่าน) */}
              <div style={{ marginTop: 8, borderTop: "1px dashed var(--posx-info-line, #cfe6ff)", paddingTop: 8 }}>
                <div style={{ fontSize: 12, color: "var(--posx-ink2, #567)", marginBottom: 6, display: "flex", alignItems: "center" }}>
                  {posText("แนบหลักฐานให้เภสัชกร (ไม่บังคับ)") + " "}<PosHelp title={posText("หลักฐานสุขภาพ")} align="right">
                    {posText("รูปใบสั่งยาและบันทึกคำแนะนำเป็นข้อมูลสุขภาพ จำกัดสิทธิ์การเปิดดูและไม่แสดงไฟล์ย้อนหลังบนเครื่องขายทั่วไป") + " "}</PosHelp>
                  {evidenceAdded > 0 ? posText(" · แนบแล้ว {v0} รายการ", { v0: evidenceAdded }) : ""}
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                  <input
                    id="pos-rx-evidence-file"
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif,application/pdf"
                    capture="environment"
                    style={{ display: "none" }}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void attachPharmacyEvidence("PRESCRIPTION_IMAGE", file);
                      e.target.value = "";
                    }}
                  />
                  <button
                    type="button"
                    disabled={evidenceBusy || !pin}
                    onClick={() => document.getElementById("pos-rx-evidence-file")?.click()}
                    style={{ padding: "6px 10px", fontSize: 12 }}
                  >
                    {evidenceBusy ? posText("กำลังแนบ…") : posText("ถ่าย/แนบใบสั่งยา")}
                  </button>
                  <input
                    value={evidenceNote}
                    onChange={(e) => setEvidenceNote(e.target.value)}
                    placeholder={posText("เลขอ้างอิงใบสั่งยา หรือบันทึกคำแนะนำ")}
                    style={{ flex: 1, minWidth: 180, padding: "6px 8px", fontSize: 12 }}
                  />
                  <button
                    type="button"
                    disabled={evidenceBusy || !evidenceNote.trim() || !pin}
                    onClick={() => void attachPharmacyEvidence(
                      /^[A-Za-z0-9\-\/]+$/.test(evidenceNote.trim()) ? "PRESCRIPTION_REF" : "COUNSELING_NOTE",
                      evidenceNote.trim()
                    )}
                    style={{ padding: "6px 10px", fontSize: 12 }}
                  >
                    {posText("บันทึก") + " "}</button>
                </div>
                {!pin && (
                  <div style={{ fontSize: 11, color: "var(--posx-danger-text, #a15)", marginTop: 4 }}>
                    {posText("ใส่ PIN ของคนขายก่อนจึงแนบได้") + " "}</div>
                )}
              </div>
            </PosDismissibleAlert>
          )}

          {/* เภสัชกรอนุมัติที่เครื่อง (9.29) — ทางหลักของร้านยาทั่วไป
              โชว์เมื่อบิลติดกฎร้านยา หรือเมื่ออนุมัติไปแล้ว (ให้เห็นว่าใครอนุมัติ) */}
          {(pharmacistAuthOffer || pharmacistAuth) && (
            <div style={{
              marginTop: 10,
              padding: 12,
              borderRadius: 10,
              border: `1px solid ${pharmacistAuth ? "var(--posx-ok-line, #b7eb8f)" : "var(--posx-info-line, #91caff)"}`,
              background: pharmacistAuth ? "var(--posx-ok-bg, #f6ffed)" : "var(--posx-info-bg, #f0f7ff)",
              display: "flex",
              flexDirection: "column",
              gap: 8,
            }}>
              {pharmacistAuth ? (
                <>
                  <div style={{ fontSize: 13, color: "var(--posx-ink2, #245)", lineHeight: 1.5 }}>
                    {posText("เภสัชกร") + " "}<b>{pharmacistAuth.name}</b> {" " + posText("อนุมัติจ่ายยาของบิลนี้แล้ว — กดชำระเงินได้เลย") + " "}{pharmacistAuth.note ? <><br />{posText("บันทึก:") + " "}{pharmacistAuth.note}</> : null}
                  </div>
                  <button
                    type="button"
                    onClick={clearPharmacistAuthorization}
                    style={{ padding: "6px 10px", fontSize: 12, alignSelf: "flex-start" }}
                  >
                    {posText("ยกเลิกการอนุมัติ") + " "}</button>
                </>
              ) : (
                <>
                  <div style={{ fontSize: 13, color: "var(--posx-ink2, #234)", lineHeight: 1.5 }}>
                    <span style={{ display: "inline-flex", alignItems: "center" }}>
                      {posText("การอนุมัติของเภสัชกร") + " "}<PosHelp title={posText("อนุมัติเฉพาะบิลนี้")} align="right">
                        {posText("เภสัชกรต้องตรวจข้อมูลและรับผิดชอบการจ่ายครั้งนี้ การอนุมัติใช้กับบิลและรายการปัจจุบันเท่านั้น เมื่อแก้ตะกร้าหรือจบบิลต้องตรวจใหม่") + " "}</PosHelp>
                    </span><br />
                    {pharmacistAuthOffer?.sku ? `${pharmacistAuthOffer.sku}: ` : ""}
                    {pharmacistAuthOffer?.status === "PHARMACY_PRESCRIPTION_REQUIRED"
                      ? posText("ยาต้องมีใบสั่งแพทย์ — เภสัชกรตรวจใบสั่งแล้วกด PIN อนุมัติได้ที่นี่")
                      : pharmacistAuthOffer?.status === "PHARMACY_POLICY_UNKNOWN"
                        ? posText("สินค้านี้ยังไม่มีนโยบายการขายที่อนุมัติไว้ — เภสัชกรรับผิดชอบการจ่ายครั้งนี้ได้")
                        : posText("รายการนี้ต้องให้เภสัชกรอนุมัติก่อนจ่าย")}
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                    <select
                      ref={pharmacistAuthSelectRef}
                      value={pharmacistAuthId}
                      onChange={(e) => setPharmacistAuthId(e.target.value)}
                      style={{ padding: "6px 8px", fontSize: 12, minWidth: 170 }}
                    >
                      <option value="">{posText("เลือกเภสัชกร…")}</option>
                      {(session?.cashiers ?? [])
                        .filter((c) => c.isPharmacist)
                        .map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name ?? c.email}{c.id === cashierId ? posText(" (ตัวเอง)") : ""}
                          </option>
                        ))}
                    </select>
                    {pharmacistAuthId && pharmacistAuthId !== cashierId && (
                      <input
                        ref={pharmacistAuthPinRef}
                        type="password"
                        inputMode="numeric"
                        value={pharmacistAuthPin}
                        onChange={(e) => setPharmacistAuthPin(e.target.value)}
                        placeholder={posText("PIN เภสัชกร")}
                        style={{ padding: "6px 8px", fontSize: 12, width: 120 }}
                      />
                    )}
                    <input
                      value={pharmacistAuthNote}
                      onChange={(e) => setPharmacistAuthNote(e.target.value)}
                      placeholder={posText("บันทึก เช่น เลขใบสั่งยา / คำแนะนำที่ให้ (ไม่บังคับ)")}
                      style={{ flex: 1, minWidth: 180, padding: "6px 8px", fontSize: 12 }}
                    />
                    <button
                      type="button"
                      onClick={applyPharmacistAuthorization}
                      style={{ padding: "8px 12px", fontSize: 13, fontWeight: 600 }}
                    >
                      {posText("เภสัชกรอนุมัติ") + " "}</button>
                  </div>
                  {(session?.cashiers ?? []).every((c) => !c.isPharmacist) && (
                    <div style={{ fontSize: 11, color: "var(--posx-danger-text, #a15)" }}>
                      {posText("ยังไม่มีใครถูกบันทึกว่าเป็นเภสัชกรผู้มีใบอนุญาตในร้านนี้ — ตั้งค่าที่หน้าผู้ใช้ก่อน") + " "}</div>
                  )}
                  {pharmacistAuthError && (
                    <div style={{ fontSize: 12, color: "var(--posx-danger-text, #c00)" }}>{pharmacistAuthError}</div>
                  )}
                </>
              )}
            </div>
          )}

          {pharmacyReviewOffer && !pharmacyReviewLink && (
            <PosDismissibleAlert style={{
              marginTop: 10,
              padding: 12,
              borderRadius: 10,
              border: "1px solid var(--posx-warn-line, #ffd591)",
              background: "var(--posx-warn-bg, #fff7e6)",
              display: "flex",
              flexDirection: "column",
              gap: 8,
            }}>
              <div style={{ fontSize: 13, color: "var(--posx-warn-text, #7a4b00)", lineHeight: 1.5 }}>
                {posText("บิลนี้ต้องส่งให้เภสัชกรตรวจ")}{pharmacyReviewOffer.requiresSafetyCheck ? posText("และซักประวัติก่อน") : ""}{posText("ก่อนรับเงิน") + " "}</div>
              <button
                type="button"
                onClick={() => void requestPharmacyReviewFromPos()}
                disabled={pharmacyReviewBusy || busy || hasPendingOrderWrite}
                style={{ padding: "10px 12px", fontSize: 14, fontWeight: 600 }}
              >
                {pharmacyReviewBusy ? posText("กำลังส่งเคส…") : posText("ส่งเคสให้เภสัชกร + พักบิล")}
              </button>
            </PosDismissibleAlert>
          )}

          </div>
          {!justSold && (<div className={tab === "sell" ? "pos-sale-checkout-footer" : undefined}>
            <div className="pos-sale-status" data-state={payBlockedReason ? "blocked" : "ready"} role="status">
              <span aria-hidden="true">{payBlockedReason ? "!" : "✓"}</span>
              <span>{payBlockedReason ?? posText("เลือกวิธีชำระและระบุยอดรับเงิน")}</span>
            </div>
          {/* Alert อยู่ก่อน CTA ตามลำดับสายตาใน mockup; ตัวปุ่มยังบอกเหตุผลซ้ำเพื่อให้
              disabled state อ่านได้ด้วยตัวเองสำหรับ screen reader และจอที่ซ่อน footer alert. */}
          <button
            className="pos-pay"
            disabled={payBlockedReason !== null || busy}
            onClick={() => void pay()}
          >
            {busy ? posText("กำลังบันทึก…") : payBlockedReason ?? posText("รับชำระ ฿{v0}", { v0: baht(amountDue) })}
          </button>
            <button
              type="button"
              className="pos-sale-footer-park"
              disabled={hasPendingOrderWrite || (cart.length === 0 && openItems.length === 0)}
              onClick={() => setParkOpen(true)}
            >
              <span aria-hidden="true">Ⅱ</span>
              <span>{posText("พักบิล")}</span>
              <kbd>F2</kbd>
            </button>
          <details className="pos-sale-bill-options">
            <summary>{tab === "sell" ? posText("ตัวเลือกบิล") : posText("ตัวเลือก")}</summary>
            <div className="pos-sale-bill-options-body">
          <button type="button" className="pos-sale-bill-options-close"
            onClick={(event) => event.currentTarget.closest("details")?.removeAttribute("open")}>
            {posText("ปิด")}
          </button>
          <button
            className="pos-sale-clear-bill"
            disabled={hasPendingOrderWrite}
            onClick={() => {
              setCart([]);
              setOpenItems([]);
              clearBoardGameCheckout();
              setPayments([{ id: "pay-1", method: "CASH", amount: "", tendered: "", ref: "" }]);
              resetToSimpleCash();
              clearBillCustomerState();
              setParkLabel("");
              scanRef.current?.clear();
              setSearchTerm("");
              setSearchResults([]);
              setNotice(null);
              scanRef.current?.focus();
            }}
            style={{ marginTop: 6, padding: "10px 0", fontSize: 14 }}
          >
            {posText("ล้างบิล") + " "}</button>
          {/* ค่าบริการ/ค่าถุง (8.6) — ไม่ใช่สินค้าในคลัง จึงไม่อยู่ในตะกร้า
              แต่รวมในยอดที่ลูกค้าจ่ายและอยู่ในฐาน VAT เหมือนบรรทัดสินค้า
              ป้ายที่พิมพ์โผล่บนใบเสร็จ ลูกค้าจึงเห็นทุกบรรทัดที่ถูกคิด */}
          {extraLines.map((row, idx) => (
            <div key={idx} style={{ display: "flex", gap: 6, marginTop: 6 }}>
              <input
                value={row.label}
                onChange={(e) => setExtraLines((cur) =>
                  cur.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x)))}
                placeholder={posText("เช่น ค่าถุง")}
                style={{ flex: 1, minWidth: 0, padding: "8px 10px", fontSize: 13 }}
              />
              <input
                value={row.unitAmount}
                inputMode="decimal"
                onChange={(e) => setExtraLines((cur) =>
                  cur.map((x, i) => (i === idx ? { ...x, unitAmount: e.target.value.replace(/[^0-9.]/g, "") } : x)))}
                placeholder={posText("บาท")}
                style={{ width: 78, padding: "8px 10px", fontSize: 13 }}
              />
              <button
                type="button"
                aria-label={posText("ลบรายการค่าบริการ")}
                onClick={() => setExtraLines((cur) => cur.filter((_, i) => i !== idx))}
                className="pos-btn-ghost"
                style={{ padding: "0 10px" }}
              >
                ✕
              </button>
            </div>
          ))}
          <button
            disabled={hasPendingOrderWrite}
            onClick={() => setExtraLines((cur) => [...cur, { label: "", unitAmount: "" }])}
            style={{ marginTop: 6, padding: "10px 0", fontSize: 14 }}
          >
            {posText("+ ค่าบริการ / ค่าถุง") + " "}</button>
          <div className="pos-block-hint" style={{ display: "flex", alignItems: "center", justifyContent: "center", marginTop: 4 }}>
            {posText("ไม่ตัดสต็อก แต่รวมในยอดชำระและแสดงบนใบเสร็จ") + " "}<PosHelp title={posText("ค่าบริการและค่าถุง")} align="right">
              {posText("ใช้กับรายการที่ไม่ใช่สินค้าในคลัง เช่น ค่าถุงหรือค่าบริการ ชื่อและยอดที่กรอกจะแสดงให้ลูกค้าเห็นบนใบเสร็จ") + " "}</PosHelp>
          </div>
          <div style={{ borderTop: "1px solid var(--pos-line)", marginTop: 12, paddingTop: 10 }}>
            <strong>{posText("ขายสินค้าชั่วคราว")}</strong>
            <p className="pos-block-hint">{posText("สำหรับสินค้าจริงที่ยังไม่มีในระบบ · รับเงินสดเท่านั้น · ไม่ตัดสต็อก · ผู้ขายต้องมีสิทธิ์เฉพาะ")}</p>
            {openItems.map((row, idx) => (
              <div key={idx} style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 7 }}>
                <input aria-label={posText("ชื่อสินค้าชั่วคราว")}
                  value={row.label} maxLength={120} disabled={hasPendingOrderWrite}
                  onChange={(e) => setOpenItems((cur) => cur.map((x, i) => i === idx ? { ...x, label: e.target.value } : x))}
                  placeholder={posText("ชื่อสินค้า")}
                  style={{ flex: "2 1 160px", minWidth: 0, padding: "8px 10px", fontSize: 13 }} />
                <input aria-label={posText("จำนวนสินค้าชั่วคราว")}
                  value={row.qty} inputMode="numeric" disabled={hasPendingOrderWrite}
                  onChange={(e) => setOpenItems((cur) => cur.map((x, i) => i === idx ? { ...x, qty: e.target.value.replace(/[^0-9]/g, "") } : x))}
                  placeholder={posText("จำนวน")}
                  style={{ flex: "0 1 65px", minWidth: 0, padding: "8px 10px", fontSize: 13 }} />
                <input aria-label={posText("ราคาต่อหน่วย")}
                  value={row.unitAmount} inputMode="decimal" disabled={hasPendingOrderWrite}
                  onChange={(e) => setOpenItems((cur) => cur.map((x, i) => i === idx ? { ...x, unitAmount: e.target.value.replace(/[^0-9.]/g, "") } : x))}
                  placeholder={posText("บาทต่อหน่วย")}
                  style={{ flex: "0 1 100px", minWidth: 0, padding: "8px 10px", fontSize: 13 }} />
                <select aria-label={posText("ประเภท VAT ของสินค้าชั่วคราว")}
                  value={row.vatCategory} disabled={hasPendingOrderWrite}
                  onChange={(e) => setOpenItems((cur) => cur.map((x, i) => i === idx ? { ...x, vatCategory: e.target.value as "V" | "N" | "" } : x))}
                  style={{ flex: "0 1 120px", padding: "8px 10px", fontSize: 13 }}>
                  <option value="">{posText("เลือก VAT")}</option>
                  <option value="V">{posText("VAT ปกติ")}</option>
                  <option value="N">{posText("ยกเว้น VAT")}</option>
                </select>
                <button type="button" aria-label={posText("ลบสินค้าชั่วคราว")}
                  disabled={hasPendingOrderWrite}
                  onClick={() => setOpenItems((cur) => cur.filter((_, i) => i !== idx))}
                  className="pos-btn-ghost" style={{ padding: "0 10px" }}>✕</button>
              </div>
            ))}
            <button type="button" disabled={hasPendingOrderWrite || openItems.length >= 10}
              onClick={() => setOpenItems((cur) => [...cur, { label: "", qty: "1", unitAmount: "", vatCategory: "" }])}
              style={{ marginTop: 7, padding: "10px 0", fontSize: 14 }}>
              {posText("+ ขายสินค้าชั่วคราว")}
            </button>
          </div>
            </div>
          </details>
          </div>)}
        </section>
        )}
      </div>
      </div>
      {modifierHit && (
        <div style={{
          position: "fixed", inset: 0, background: "rgba(13,35,29,0.68)",
          display: "flex", alignItems: "center", justifyContent: "center", padding: 16, zIndex: 65,
        }}>
          <div role="dialog" aria-modal="true" aria-label={posText("เลือกตัวเลือก {v0}", { v0: modifierHit.productName })}
            style={{ width: 520, maxWidth: "100%", maxHeight: "80vh", overflow: "auto", background: "var(--pos-surface)", color: "var(--pos-text)", borderRadius: 14, boxShadow: "0 18px 60px rgba(0,0,0,.28)" }}>
            <div style={{ padding: "14px 16px", borderBottom: "1px solid var(--pos-line)" }}>
              <div style={{ fontSize: 17, fontWeight: 700 }}>{posText("เลือกตัวเลือก")}</div>
              <div style={{ marginTop: 3, color: "var(--pos-muted)", fontSize: 13 }}>{modifierHit.productName}{modifierHit.size !== "-" ? ` · ${modifierHit.size}` : ""}</div>
            </div>
            <div style={{ padding: 14, display: "grid", gap: 8 }}>
              {(modifierHit.modifiers ?? []).map((modifier) => {
                const checked = selectedModifierCodes.includes(modifier.code);
                return <label key={modifier.code} style={{
                  display: "flex", alignItems: "center", gap: 12, padding: "12px 14px",
                  border: `1px solid ${checked ? "var(--posx-ok-line, #2b9b74)" : "var(--pos-line)"}`,
                  borderRadius: 10, background: checked ? "rgba(43,155,116,.1)" : "var(--pos-sunken)", cursor: "pointer",
                }}>
                  <input type="checkbox" checked={checked} onChange={() => setSelectedModifierCodes((current) =>
                    current.includes(modifier.code) ? current.filter((code) => code !== modifier.code) : [...current, modifier.code]
                  )} style={{ width: 20, height: 20 }} />
                  <span style={{ flex: 1 }}><strong>{modifier.name}</strong><br /><small style={{ color: "var(--pos-muted)" }}>{modifier.code}</small></span>
                </label>;
              })}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1.4fr", gap: 8, padding: "12px 14px", borderTop: "1px solid var(--pos-line)" }}>
              <button type="button" onClick={() => { setModifierHit(null); setSelectedModifierCodes([]); scanRef.current?.focus(); }} style={{ minHeight: 44 }}>{posText("ยกเลิก")}</button>
              <button type="button" onClick={() => {
                addHitWithModifiers(modifierHit, selectedModifierCodes);
                setModifierHit(null);
                setSelectedModifierCodes([]);
                scanRef.current?.focus();
              }} style={{ minHeight: 44, background: "var(--posx-ok-bg, #176b52)", color: "#fff", border: 0, borderRadius: 7, fontWeight: 700 }}>
                {posText("เพิ่มลงตะกร้า")}{selectedModifierCodes.length ? posText(" · {v0} ตัวเลือก", { v0: selectedModifierCodes.length }) : ""}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* พักบิล (7.97) — ถามแค่ชื่อที่ใช้เรียกกลับ ไม่ถาม PIN เพราะไม่แตะเงินและสต็อก */}
      {parkOpen && (
        <div style={{
          position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)",
          display: "flex", alignItems: "center", justifyContent: "center", padding: 16, zIndex: 60,
        }}>
          <form
            role="dialog"
            aria-modal="true"
            aria-label={posText("พักบิล")}
            onSubmit={(event) => { event.preventDefault(); void doParkSale(); }}
            style={{
              background: "var(--pos-surface)", color: "var(--pos-text)", borderRadius: 12, width: 420, maxWidth: "100%",
              padding: 16, display: "flex", flexDirection: "column", gap: 10,
            }}
          >
            <strong style={{ fontSize: 16 }}>{posText("พักบิล")} · {itemCount} {posText("ชิ้น")} · ฿{baht(amountDue)}</strong>
            <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 13 }}>
              {posText("ชื่อที่ใช้เรียกบิลกลับ")}
              <input
                autoFocus
                maxLength={60}
                value={parkLabel}
                disabled={parkBusy}
                placeholder={posText("เช่น ชื่อลูกค้า หรือสีเสื้อ")}
                onChange={(event) => setParkLabel(event.target.value)}
                style={{ width: "100%" }}
              />
            </label>
            <span style={{ fontSize: 12, color: "var(--pos-muted)" }}>
              {posText("ยังไม่ใช่การขาย ไม่จองสต็อก และบิลที่พักไว้จะหายไปเมื่อปิดกะ")}
            </span>
            {parkError && <span role="alert" style={{ fontSize: 13, color: "var(--posx-danger-text, #c9455a)" }}>{parkError}</span>}
            <div style={{ display: "flex", gap: 8 }}>
              <button type="button" className="pos-btn-ghost" disabled={parkBusy} onClick={closeParkDialog}
                style={{ padding: "10px 16px", fontSize: 14, minHeight: 44 }}>
                {posText("ยกเลิก")}
              </button>
              <button type="submit" disabled={parkBusy}
                style={{ flex: 1, minHeight: 44, background: "var(--posx-ok-bg, #176b52)", color: "#fff", border: 0, borderRadius: 7, fontWeight: 700 }}>
                {parkBusy ? posText("กำลังบันทึก…") : posText("พักบิลนี้")}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* สมัครสมาชิก (7.96) — การค้นอยู่ในแผงชำระเงินแล้ว กล่องนี้ทำแค่การสมัคร
          ซึ่งเกิดนาน ๆ ครั้ง จึงคุ้มที่จะกินพื้นที่และมี numpad ให้กดด้วยนิ้ว
          สองขั้น (เบอร์ → ชื่อ) เพราะฟอร์มสองช่องพร้อมกันบนจอทัชกดผิดช่องบ่อย */}
      {enrollOpen && (
        <div
          // ห้ามปิดด้วยการแตะฉากหลัง — จอทัชโดนขอบง่ายมาก และการปิดจะทิ้งเบอร์ที่
          // พิมพ์ค้างไว้ทั้งหมด · ปิดได้ทางปุ่ม ✕ กับ Esc เท่านั้น
          style={{
            position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)",
            display: "flex", alignItems: "center", justifyContent: "center",
            padding: 16, zIndex: 60,
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={posText("สมัครสมาชิกใหม่")}
            style={{ background: "var(--pos-surface)", color: "var(--pos-text)", borderRadius: 12, width: 520, maxWidth: "100%", overflow: "hidden" }}
          >
            <div
              style={{
                padding: "10px 14px", fontSize: 13, fontWeight: 600,
                borderBottom: "1px solid var(--pos-line)",
                display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8,
              }}
            >
              <span>{posText("สมัครสมาชิก ·") + " "}{enrollStep === "phone" ? posText("1/2 เบอร์โทร") : posText("2/2 ชื่อลูกค้า")}</span>
              <span style={{ display: "flex", alignItems: "center", gap: 10 }}>
                {/* บอกสถานะ PIN ตั้งแต่หัวกล่อง ไม่ให้กรอกจนจบแล้วเจอ 403 */}
                <span style={{ fontSize: 12, color: cashierId && pin ? "var(--posx-ok-text, #12805c)" : "var(--posx-danger-text, #c9455a)" }}>
                  {cashierId && pin ? posText("PIN พร้อม") : posText("ยังไม่ได้ใส่ PIN")}
                </span>
                <button
                  type="button"
                  onClick={() => setEnrollOpen(false)}
                  aria-label={posText("ปิด")}
                  style={{ background: "none", border: "none", color: "var(--pos-text)", fontSize: 16, padding: 4, lineHeight: 1 }}
                >
                  ✕
                </button>
              </span>
            </div>

            {enrollStep === "phone" ? (
              <div style={{ padding: 14, display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,200px)", gap: 14 }}>
                <div style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0 }}>
                  <div
                    aria-live="polite"
                    style={{
                      background: "var(--pos-sunken)", border: "1px solid var(--posx-ok-line, #5dcaa5)", borderRadius: 8,
                      padding: "10px 12px", fontSize: 22, letterSpacing: 1, minHeight: 46,
                      fontVariantNumeric: "tabular-nums", wordBreak: "break-all",
                    }}
                  >
                    {enrollPhone || <span style={{ color: "var(--pos-muted)", fontSize: 15 }}>{posText("เบอร์โทรลูกค้า")}</span>}
                  </div>
                  <span style={{ fontSize: 12, color: "var(--pos-muted)" }}>
                    {posText("เบอร์นี้ใช้ค้นสมาชิกครั้งต่อไป · ลูกค้าที่เคยคุยผ่าน LINE จะถูกผูกกับข้อมูลเดิม ไม่สร้างซ้ำ") + " "}</span>
                  {cart.length > 0 && (
                    <span style={{ fontSize: 12, color: "var(--pos-muted)" }}>
                      {posText("ค้างอยู่ในตะกร้า ·") + " "}{itemCount} {" " + posText("ชิ้น ฿")}{baht(amountDue)}
                    </span>
                  )}
                  <button
                    type="button"
                    className="pos-btn-ghost"
                    disabled={!isEnrollablePhone(enrollPhone)}
                    onClick={() => setEnrollStep("name")}
                    style={{ marginTop: "auto", padding: "10px 0", fontSize: 14 }}
                  >
                    {posText("ถัดไป →") + " "}</button>
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 7, minWidth: 0 }}>
                  {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((digit) => (
                    <button
                      key={digit}
                      type="button"
                      onClick={() => setEnrollPhone((cur) => (cur.length >= 20 ? cur : cur + digit))}
                      style={{
                        background: "var(--pos-surface)", border: "1px solid var(--pos-line-strong)",
                        borderRadius: 8, color: "var(--pos-text)", padding: "13px 0", fontSize: 19, cursor: "pointer",
                      }}
                    >
                      {digit}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setEnrollPhone("")}
                    style={{ background: "var(--pos-sunken)", border: "1px solid var(--pos-line)", borderRadius: 8, color: "var(--pos-muted)", padding: "13px 0", fontSize: 13, cursor: "pointer" }}
                  >
                    {posText("ล้าง") + " "}</button>
                  <button
                    type="button"
                    onClick={() => setEnrollPhone((cur) => (cur.length >= 20 ? cur : cur + "0"))}
                    style={{ background: "var(--pos-surface)", border: "1px solid var(--pos-line-strong)", borderRadius: 8, color: "var(--pos-text)", padding: "13px 0", fontSize: 19, cursor: "pointer" }}
                  >
                    0
                  </button>
                  <button
                    type="button"
                    aria-label={posText("ลบตัวท้าย")}
                    onClick={() => setEnrollPhone((cur) => cur.slice(0, -1))}
                    style={{ background: "var(--pos-sunken)", border: "1px solid var(--pos-line)", borderRadius: 8, color: "var(--pos-text)", padding: "13px 0", fontSize: 17, cursor: "pointer" }}
                  >
                    ⌫
                  </button>
                </div>
              </div>
            ) : (
              <div style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
                <span style={{ fontSize: 13, color: "var(--pos-muted)" }}>{posText("เบอร์") + " "}{enrollPhone}</span>
                <input
                  autoFocus
                  placeholder={posText("ชื่อลูกค้า")}
                  value={enrollName}
                  onChange={(e) => setEnrollName(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter" && cashierId && pin) void enrollMemberFromPos(); }}
                  style={{ width: "100%" }}
                />
                <span style={{ fontSize: 12, color: "var(--pos-muted)" }}>
                  {posText("เบอร์ที่มีลูกค้าเดิมอยู่แล้วจะใช้ชื่อเดิม ไม่ทับด้วยชื่อนี้") + " "}</span>
                {/* สมัครสมาชิก = เขียน CRM จริง ต้องมีคนรับผิดชอบ (PIN) เสมอ */}
                {(!cashierId || !pin) && (
                  <span style={{ fontSize: 12, color: "var(--posx-danger-text, #c9455a)" }}>
                    {posText("เลือกผู้ขายและใส่ PIN ที่แถบด้านบนก่อน จึงสมัครสมาชิกได้") + " "}</span>
                )}
                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    type="button"
                    className="pos-btn-ghost"
                    onClick={() => setEnrollStep("phone")}
                    style={{ padding: "10px 16px", fontSize: 14 }}
                  >
                    {posText("← ย้อนกลับ") + " "}</button>
                  <button
                    type="button"
                    className="pos-btn-ghost"
                    onClick={() => void enrollMemberFromPos()}
                    disabled={!cashierId || !pin}
                    style={{ flex: 1, padding: "10px 0", fontSize: 14 }}
                  >
                    {posText("สมัครสมาชิก") + " "}</button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* รูปสินค้าเต็มจอ — การสแกนถูกพักไว้ระหว่างนี้ (blockingOverlayOpen) ไม่งั้น
          ของที่ยิงเข้ามาจะเข้าตะกร้าอยู่หลังรูปโดยไม่มีใครเห็น
          ปิดได้ 3 ทาง: แตะฉากหลัง · ปุ่ม ✕ · Esc — มีลูกค้ายืนรออยู่ตรงหน้า */}
      {imagePreview && (
        <div
          onClick={() => setImagePreview(null)}
          style={{
            position: "fixed", inset: 0, background: "rgba(0,0,0,0.75)",
            display: "flex", alignItems: "center", justifyContent: "center",
            padding: 16, zIndex: 70,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label={posText("รูปสินค้า {v0}", { v0: imagePreview.label })}
            style={{
              background: "var(--posx-inkbg, #111)", color: "#fff", borderRadius: 12,
              maxWidth: "min(560px, 100%)", overflow: "hidden",
            }}
          >
            <div
              style={{
                padding: "10px 14px", fontSize: 13, fontWeight: 600,
                borderBottom: "1px solid rgba(255,255,255,0.14)",
                display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12,
              }}
            >
              <span>{imagePreview.label}</span>
              <button
                type="button"
                onClick={() => setImagePreview(null)}
                aria-label={posText("ปิด")}
                style={{ background: "none", border: "none", color: "#fff", fontSize: 16, padding: 4, lineHeight: 1 }}
              >
                ✕
              </button>
            </div>
            {/* contain ไม่ใช่ cover — รูปย่อครอบได้เพราะแค่ให้จำของ แต่ตรงนี้คนกำลัง
                อ่านฉลาก การครอบตัดตัวหนังสือที่เขามาดูทิ้งพอดี */}
            <img
              src={imagePreview.url}
              alt={imagePreview.label}
              style={{
                display: "block", width: "100%", maxHeight: "70vh",
                objectFit: "contain", background: "var(--posx-inkbg, #000)",
              }}
            />
          </div>
        </div>
      )}
      {cameraModalOpen && (
        <div
          onClick={() => setCameraModalOpen(false)}
          style={{
            position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)",
            display: "flex", alignItems: "center", justifyContent: "center",
            padding: 16, zIndex: 60,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label={posText("สแกนด้วยกล้องมือถือ")}
            style={{
              background: "var(--posx-inkbg, #111)", color: "#fff", borderRadius: 12, width: 340, maxWidth: "100%",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                padding: "10px 14px", fontSize: 13, fontWeight: 600,
                borderBottom: "1px solid rgba(255,255,255,0.14)",
                display: "flex", justifyContent: "space-between", alignItems: "center",
              }}
            >
              <span>{posText("สแกนด้วยกล้อง (โหมดเทส)")}</span>
              <button
                type="button"
                onClick={() => setCameraModalOpen(false)}
                aria-label={posText("ปิด")}
                style={{ background: "none", border: "none", color: "#fff", fontSize: 16, padding: 4, lineHeight: 1 }}
              >
                ✕
              </button>
            </div>
            <div style={{ position: "relative", background: "var(--posx-inkbg, #000)", lineHeight: 0 }}>
              {/* muted+playsInline บังคับสำหรับ autoplay บนมือถือ — ขาดตัวใดตัวหนึ่งแล้ว
                  Safari/Chrome บนมือถือจะไม่เล่นวิดีโอให้เอง */}
              <video
                ref={cameraVideoRef}
                playsInline
                muted
                style={{ width: "100%", maxHeight: 260, objectFit: "cover", display: "block" }}
              />
              <div
                aria-hidden="true"
                style={{
                  position: "absolute", inset: 0, display: "flex",
                  alignItems: "center", justifyContent: "center", pointerEvents: "none",
                }}
              >
                <div style={{ width: 160, height: 160, border: "2px solid var(--posx-warn-line, #f0a468)", borderRadius: 10 }} />
              </div>
            </div>
            <div style={{ padding: "10px 14px", fontSize: 12, color: cameraError ? "var(--posx-danger-text, #ffb4a3)" : "var(--posx-muted, #c7cdc3)" }}>
              {cameraError
                || (cameraPreparing ? posText("กำลังเตรียมตัวอ่านบาร์โค้ดสำหรับเบราว์เซอร์นี้…") : null)
                || posText("ส่องกล้องให้เห็นบาร์โค้ด/QR ชัด ๆ — เจอแล้วเพิ่มลงตะกร้าให้อัตโนมัติ")}
            </div>
          </div>
        </div>
      )}
      {receipt && (
        <div
          onClick={() => setReceiptModalOpen(false)}
          style={
            receiptModalOpen
              ? {
                  position: "fixed", inset: 0, background: "rgba(0,0,0,0.45)",
                  display: "flex", alignItems: "center", justifyContent: "center",
                  padding: 16, zIndex: 50,
                }
              : // ยังต้องอยู่ใน DOM ให้ window.print() ใช้ได้ แต่ไม่กินพื้นที่จอ
                { position: "absolute", left: -10000, top: 0, width: 1, height: 1, overflow: "hidden" }
          }
        >
          {/* การ์ดเดียวจบ: หัวเรื่อง (ผลของบิล) → กระดาษ → แถบปุ่ม
              ปุ่มเคยลอยอยู่นอกกระดาษบนพื้น overlay ซึ่งอ่านเหมือนหน้ายังโหลดไม่เสร็จ */}
          <div
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label={posText("ใบเสร็จ")}
            style={{
              background: "var(--posx-surface, #fff)", color: "var(--posx-ink, #111)", borderRadius: 12, width: 380, maxWidth: "100%",
              maxHeight: "90vh", display: "flex", flexDirection: "column", overflow: "hidden",
            }}
          >
          {/* ใบเสร็จ: พิมพ์ผ่าน print dialog ของเบราว์เซอร์ก่อน — ใช้ได้กับเครื่องพิมพ์
              ที่ลง driver ไว้แล้วโดยไม่ต้องเขียน ESC/POS · ESC/POS ผ่าน WebUSB
              (พร้อมคำสั่งเปิดลิ้นชัก) ค่อยทำเมื่อได้เครื่องจริงมาทดสอบ */}
          <div style={{
            display: "flex", alignItems: "center", gap: 10,
            padding: "12px 14px", borderBottom: "1px solid var(--posx-line, #e5e5e5)",
          }}>
            <span style={{
              fontSize: 12, padding: "3px 10px", borderRadius: 8, whiteSpace: "nowrap",
              background: receipt.receiptType === "return" ? "var(--posx-danger-bg, #fdecec)" : "var(--posx-ok-bg, #e7f6ec)",
              color: receipt.receiptType === "return" ? "var(--posx-danger-text, #a32d2d)" : "var(--posx-ok-text, #1a6b3c)",
            }}>
              {receipt.receiptType === "return" ? posText("ใบรับคืนสินค้า") : receipt.receiptType === "exchange" ? posText("เปลี่ยนสินค้า") : posText("สำเร็จ")}
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 15, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {receipt.receiptType === "return"
                  ? receipt.docNo ? posText("ใบลดหนี้ {v0}", { v0: receipt.docNo }) : posText("ใบรับคืนสินค้า")
                  : receipt.docNo ?? (receipt.receiptType === "exchange" ? posText("ใบเตรียมเปลี่ยนสินค้า") : posText("(ไม่มีเลขใบกำกับ)"))}
              </div>
              <div style={{ fontSize: 12, color: "var(--posx-muted, #666)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                ฿{baht(receipt.refundTotal ?? receipt.total)} · {receipt.receiptType === "return"
                  ? (getReturnPaymentLabel(receipt) ?? posText("คืนเงินตามบิลเดิม"))
                  : receipt.paymentLabel}
                {(!receipt.receiptType || receipt.receiptType === "sale") && receipt.change != null
                  ? posText(" · เงินทอน ฿{v0}", { v0: baht(receipt.change) })
                  : ""}
              </div>
              {receipt.receiptType === "return" && (
                <div style={{ fontSize: 12, color: "var(--posx-warn-text, #8a6100)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {posText("เอกสารรับคืนแยกจากบิลขายเดิม")}{receipt.referenceDocNo ? posText(" · อ้างอิง {v0}", { v0: receipt.referenceDocNo }) : ""}
                </div>
              )}
              {(!receipt.receiptType || receipt.receiptType === "sale") && activeReceiptRefundSummary?.hasReturnActivity && (
                <div style={{ fontSize: 12, color: "var(--posx-warn-text, #8a6100)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {posText("นี่คือใบขายเดิม · คืนแล้ว ฿")}{baht(activeReceiptRefundSummary.refundedTotal)} {" " + posText("· คงเหลือหลังคืน ฿")}{baht(activeReceiptRefundSummary.remainingAfterRefund)}
                </div>
              )}
            </div>
            <button
              onClick={() => setReceiptModalOpen(false)}
              aria-label={posText("ปิด")}
              style={{ padding: "6px 12px", fontSize: 16, lineHeight: 1 }}
            >
              ✕
            </button>
          </div>

            <div style={{
            overflowY: "auto", background: "var(--posx-soft, #f4f4f4)",
            padding: 14, display: "flex", justifyContent: "center",
          }}>
          <div style={{ width: 280, maxWidth: "100%" }}>
            {(!receipt.receiptType || receipt.receiptType === "sale") && activeReceiptRefundSummary?.hasReturnActivity && (
              <PosDismissibleAlert style={{
                marginBottom: 10, padding: "10px 12px", borderRadius: 8,
                background: "var(--posx-warn-bg, #fff7e6)", color: "var(--posx-warn-text, #8a6100)", fontSize: 12, lineHeight: 1.5,
              }}>
                {posText("ใบนี้คือใบขายเดิม ยอดสุทธิบนกระดาษยังเป็นยอดตอนขายจริง") + " "}<br />
                {posText("คืนแล้ว ฿")}{baht(activeReceiptRefundSummary.refundedTotal)} {" " + posText("· คงเหลือหลังคืน ฿")}{baht(activeReceiptRefundSummary.remainingAfterRefund)}
                {activeReceiptRefundSummary.pendingRefundTotal > 0
                  ? <><br />{posText("ยังมีรอยืนยันคืนเงินจริง ฿")}{baht(activeReceiptRefundSummary.pendingRefundTotal)}</>
                  : null}
              </PosDismissibleAlert>
            )}
          <ReceiptPaper payload={receiptPayloadOf(receipt)} />
          </div>
          </div>

          {/* ท้ายโมดัลแยกสองแถวโดยตั้งใจ: แถวบน = สิ่งที่แคชเชียร์กดทุกบิล (พิมพ์/ลิ้นชัก/ปิด)
              แถวล่าง = ส่งสำเนาให้ลูกค้า ซึ่งมีช่องกรอกยาว · แถวเดียวบนจอเคาน์เตอร์แคบ
              ทำให้ปุ่มพิมพ์ถูกบีบจนข้อความตกบรรทัดและปุ่มปิดหลุดขอบ */}
          <div style={{
            display: "flex", flexDirection: "column", gap: 8,
            padding: "12px 14px", borderTop: "1px solid var(--posx-line, #e5e5e5)",
          }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <button
                onClick={() => void printReceipt(false)}
                disabled={receiptPrinter.disabled}
                style={{ flex: "1 1 200px", minWidth: 160, padding: "10px 16px", whiteSpace: "nowrap" }}
              >
                {receipt.receiptType === "return"
                  ? posText("พิมพ์ใบรับคืน")
                  : receipt.receiptType === "exchange" ? posText("พิมพ์ใบเตรียมเปลี่ยน") : posText("พิมพ์ใบเสร็จ")} <span style={{ fontSize: 11, color: "var(--posx-muted, #888)" }}>Enter</span>
              </button>
              <ReceiptPrinterStatus />
              {/* ปุ่มลิ้นชักโผล่เฉพาะตอนต่อเครื่องพิมพ์ ESC/POS ได้จริง — print dialog เปิดลิ้นชักไม่ได้ */}
              {printerReady && (
                <button
                  onClick={() => void openCashDrawer()}
                  style={{ padding: "10px 14px", whiteSpace: "nowrap" }}
                  title={posText("เปิดลิ้นชักเงินสด")}
                >
                  {posText("ลิ้นชัก") + " "}</button>
              )}
              <button
                onClick={() => setReceiptModalOpen(false)}
                style={{ padding: "10px 16px", whiteSpace: "nowrap", marginLeft: "auto" }}
              >
                {posText("ปิด") + " "}<span style={{ fontSize: 11, color: "var(--posx-muted, #888)" }}>Esc</span>
              </button>
            </div>
            {/* ส่งสำเนาให้ลูกค้า (8.6) — ไม่ใช่เอกสารภาษีใบใหม่ อ่านเลขจากใบที่ออกแล้ว
                ช่องกรอกชนะข้อมูลในระบบ เพราะพนักงานถามอีเมลปากเปล่าเป็นเรื่องปกติ
                และบิลอาจไม่ผูกลูกค้าเลย */}
            {receipt?.orderId && (!receipt.receiptType || receipt.receiptType === "sale") && (
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <input
                  value={receiptToDraft.orderId === receipt.orderId ? receiptToDraft.to : ""}
                  onChange={(e) => setReceiptToDraft({ orderId: receipt.orderId!, to: e.target.value })}
                  placeholder={posText("อีเมลลูกค้า (เว้นว่าง = ใช้ของในระบบ)")}
                  style={{ flex: "1 1 220px", minWidth: 180, padding: "10px 12px", fontSize: 13 }}
                />
                <button
                  disabled={sendingReceipt}
                  onClick={() => void doSendReceipt(receipt.orderId!, "email")}
                  style={{ padding: "10px 14px", whiteSpace: "nowrap" }}
                  title={posText("ส่งใบเสร็จทางอีเมล")}
                >
                  {posText("ส่งอีเมล") + " "}</button>
                <button
                  disabled={sendingReceipt}
                  onClick={() => void doSendReceipt(receipt.orderId!, "line")}
                  style={{ padding: "10px 14px", whiteSpace: "nowrap" }}
                  title={posText("ส่งใบเสร็จทาง LINE (ลูกค้าต้องผูก LINE กับร้านไว้)")}
                >
                  {posText("ส่ง LINE") + " "}</button>
              </div>
            )}
          </div>
          </div>
        </div>
      )}
      <OrderAlertSettingsModal open={alertSettingsOpen} onClose={() => setAlertSettingsOpen(false)}
        alerts={alerts} kinds={POS_ALERT_KINDS} />
    </div>
  );
}

/**
 * บาร์โค้ดเลขบิลบนจอและใน print dialog
 * (ทาง ESC/POS ใช้คำสั่งบาร์โค้ดของเครื่องพิมพ์เอง ไม่ได้ส่งภาพนี้ไป)
 */
