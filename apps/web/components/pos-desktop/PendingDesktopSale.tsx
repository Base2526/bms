"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Modal } from "antd";
import { usePosText } from "@/lib/pos/usePosText";
import { POS_SALE_MUTATION, POS_SALE_RECOVERY_QUERY, posGraphqlRequest } from "@/lib/pos/mobileFlowGraphql";
import { clearDesktopSaleAttempt, loadDesktopSaleAttempt, type DesktopSaleAttempt } from "@/lib/pos/desktopSaleAttempt";

type Outcome = { status: string; reason?: string | null; orderId?: string | null; receiptNo?: string | null; billNo?: string | null };

/**
 * A bill that was sent before the app closed, with no answer. Selling waits until it is settled:
 * already sold, sent again with its own key, or dropped by the cashier after the server says it
 * holds no payment for it.
 */
export default function PendingDesktopSale({ token, cashier, pin, shiftId, cashierName, onSettled }: {
  token: string;
  cashier: { id: string } | null;
  pin: string;
  shiftId: string | null;
  cashierName: (id: string) => string | null;
  onSettled: (message: string) => void;
}) {
  const posText = usePosText();
  const [attempt, setAttempt] = useState<DesktopSaleAttempt | null>(null);
  const [unsaved, setUnsaved] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const checked = useRef("");
  const settled = useRef(onSettled);
  settled.current = onSettled;

  // Once per page load: an attempt started later belongs to the open payment screen.
  useEffect(() => { setAttempt(loadDesktopSaleAttempt()); }, []);

  const settle = useCallback((done: DesktopSaleAttempt, text: string) => {
    clearDesktopSaleAttempt(done.key);
    setAttempt(null);
    settled.current(text);
  }, []);

  const soldText = useCallback((done: DesktopSaleAttempt, sale: Outcome) =>
    posText("บิลก่อนหน้า {v0} ยอด ฿{v1} บันทึกแล้ว ไม่ต้องเก็บเงินซ้ำ", {
      v0: sale.receiptNo ?? sale.billNo ?? String(sale.orderId ?? "").slice(0, 8).toUpperCase(), v1: done.total.toFixed(2),
    }), [posText]);

  const look = useCallback(async (target: DesktopSaleAttempt) => {
    if (!cashier || !pin) return;
    setBusy(true);
    setMessage("");
    setUnsaved(false);
    try {
      const data = await posGraphqlRequest<{ bmsPosSaleRecovery: Outcome }>(token, POS_SALE_RECOVERY_QUERY, {
        input: { cashierUserId: cashier.id, pin, idempotencyKey: target.key },
      });
      const found = data.bmsPosSaleRecovery;
      if (found?.status === "SOLD" || found?.status === "DEPOSIT_TAKEN") settle(target, soldText(target, found));
      else if (found?.status === "EMPTY") setUnsaved(true);
      else setMessage(found?.reason ?? posText("ยังตรวจผลรายการเดิมไม่ได้ กรุณาลองอีกครั้ง"));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : posText("ยังตรวจผลรายการเดิมไม่ได้ กรุณาลองอีกครั้ง"));
    } finally { setBusy(false); }
  }, [cashier, pin, posText, settle, soldText, token]);

  useEffect(() => {
    if (!attempt || !cashier || !pin || checked.current === `${attempt.key}:${cashier.id}`) return;
    checked.current = `${attempt.key}:${cashier.id}`;
    void look(attempt);
  }, [attempt, cashier, look, pin]);

  if (!attempt || !cashier || !pin) return null;
  const sameCashier = attempt.input.cashierUserId === cashier.id;
  const sameShift = attempt.shiftId === shiftId;

  const resend = async () => {
    setBusy(true);
    setMessage("");
    try {
      const data = await posGraphqlRequest<{ bmsPosSale: Outcome }>(token, POS_SALE_MUTATION, { input: { ...attempt.input, pin } });
      if (data.bmsPosSale?.status === "SOLD" && data.bmsPosSale.orderId) settle(attempt, soldText(attempt, data.bmsPosSale));
      else setMessage(data.bmsPosSale?.reason ?? posText("ขายไม่สำเร็จ ({v0})", { v0: data.bmsPosSale?.status ?? "-" }));
    } catch (error) {
      // The answer is missing again, so nothing may be dropped until the server is asked.
      setUnsaved(false);
      setMessage(error instanceof Error ? error.message : posText("ยังตรวจผลรายการเดิมไม่ได้ กรุณาลองอีกครั้ง"));
    } finally { setBusy(false); }
  };

  return (
    <Modal open closable={false} maskClosable={false} keyboard={false} title={posText("มีบิลที่ยังไม่ทราบผลจากก่อนเปิดแอป")}
      footer={unsaved ? [
        <Button key="drop" danger disabled={busy}
          onClick={() => settle(attempt, posText("ทิ้งบิลเดิมแล้ว เริ่มบิลใหม่ได้"))}>{posText("ไม่ได้รับเงิน ทิ้งบิลนี้")}</Button>,
        <Button key="send" type="primary" loading={busy} disabled={!sameCashier || !sameShift} onClick={() => void resend()}>{posText("บันทึกบิลเดิม")}</Button>,
      ] : [
        <Button key="check" type="primary" loading={busy} onClick={() => void look(attempt)}>{posText("ตรวจอีกครั้ง")}</Button>,
      ]}>
      <p>{posText("ยอด ฿{v0}", { v0: attempt.total.toFixed(2) })}</p>
      {unsaved && <p>{posText("เซิร์ฟเวอร์ยังไม่มีการรับเงินของบิลนี้ ถ้ารับเงินจากลูกค้าแล้วให้บันทึกบิลเดิม ห้ามคิดเงินใหม่")}</p>}
      {unsaved && !sameCashier && <p>{posText("ต้องให้ {v0} เข้าสู่ระบบเพื่อบันทึกบิลเดิม", { v0: cashierName(attempt.input.cashierUserId) ?? posText("พนักงาน") })}</p>}
      {unsaved && !sameShift && <p>{posText("กะของบิลนี้ปิดแล้ว ถ้ารับเงินไว้ให้ขายใหม่ในกะนี้แล้วแจ้งผู้จัดการ")}</p>}
      {message && <p role="alert">{message}</p>}
    </Modal>
  );
}
