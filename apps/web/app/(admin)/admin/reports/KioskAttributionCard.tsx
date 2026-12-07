"use client";

import { useEffect, useState } from "react";
import { Alert, Card, Col, Row, Statistic, Typography } from "antd";
import { useI18n } from "@/lib/i18nContext";

type KioskAttribution = {
  requestCount: number; pendingRequestCount: number; acceptedRequestCount: number;
  rejectedRequestCount: number; expiredRequestCount: number; linkedRequestCount: number;
  linkedLineCount: number; acceptedPiecesWithEvidence: number;
  paidRestaurantBillCount: number; fullyReturnedPaidBillCount: number;
  voidedPaidBillCount: number; kioskOnlyBillCount: number;
  mixedBillCount: number | null; unattributedBillCount: number;
  kioskLinkedPartialBillCount: number | null;
  paidKioskPiecesBeforeReturns: number; kioskLinkedReturnEventCount: number;
  kioskLinkedReturnedPieces: number; kioskLinkedVoidEventCount: number;
  kioskLinkedReturnLinesWithoutPackQty: number; revenue: null;
};

export default function KioskAttributionCard({ from, to, locationId, refreshToken }: {
  from: string; to: string; locationId?: string; refreshToken: number;
}) {
  const { lang } = useI18n();
  const en = lang === "en";
  const [report, setReport] = useState<KioskAttribution | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ from, to });
    if (locationId) params.set("locationId", locationId);
    setReport(null); setError(false);
    void fetch(`/api/bms/reports/kiosk-attribution?${params}`, {
      cache: "no-store", signal: controller.signal,
    }).then(async (response) => {
      if (!response.ok) throw new Error();
      return response.json() as Promise<KioskAttribution>;
    }).then((value) => { if (!controller.signal.aborted) setReport(value); })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [from, to, locationId, refreshToken]);
  return <Card title="BMS Kiosk" style={{ marginTop: 16 }}>
    {error ? <Alert type="warning" showIcon closable message={en ? "Kiosk attribution is unavailable" : "ตรวจข้อมูลที่มา Kiosk ไม่ได้"} /> : null}
    {!error && !report ? <p>{en ? "Loading source evidence…" : "กำลังตรวจหลักฐานที่มา…"}</p> : null}
    {report && <>
      <Row gutter={[16, 16]}>
        <Col xs={12} md={6}><Statistic title={en ? "Requests submitted" : "คำขอที่ส่ง"} value={report.requestCount} /></Col>
        <Col xs={12} md={6}><Statistic title={en ? "Awaiting review" : "รอตรวจ"} value={report.pendingRequestCount} /></Col>
        <Col xs={12} md={6}><Statistic title={en ? "Accepted requests" : "คำขอที่รับ"} value={report.acceptedRequestCount} /></Col>
        <Col xs={12} md={6}><Statistic title={en ? "Rejected requests" : "คำขอที่ปฏิเสธ"} value={report.rejectedRequestCount} /></Col>
        <Col xs={12} md={6}><Statistic title={en ? "Expired requests" : "คำขอที่หมดอายุ"} value={report.expiredRequestCount} /></Col>
        <Col xs={12} md={6}><Statistic title={en ? "Restaurant bills ever paid" : "บิลร้านอาหารที่เคยชำระ"} value={report.paidRestaurantBillCount} /></Col>
        <Col xs={12} md={6}><Statistic title={en ? "Kiosk-only bills ever paid" : "บิล Kiosk ล้วนที่เคยชำระ"} value={report.kioskOnlyBillCount} /></Col>
        <Col xs={12} md={6}><Statistic title={en ? "Proven mixed bills ever paid" : "บิลผสมที่พิสูจน์ได้และเคยชำระ"} value={report.mixedBillCount ?? "—"} /></Col>
        <Col xs={12} md={6}><Statistic title={en ? "Kiosk bills with incomplete line evidence" : "บิล Kiosk ที่หลักฐานบางรายการไม่ครบ"} value={report.kioskLinkedPartialBillCount ?? "—"} /></Col>
        <Col xs={12} md={6}><Statistic title={en ? "Kiosk-linked bills now fully returned" : "บิลที่ผูก Kiosk และคืนเต็มแล้ว"} value={report.fullyReturnedPaidBillCount} /></Col>
        <Col xs={12} md={6}><Statistic title={en ? "Kiosk-linked bills voided after payment" : "บิลที่ผูก Kiosk และยกเลิกหลังชำระ"} value={report.voidedPaidBillCount} /></Col>
        <Col xs={12} md={6}><Statistic title={en ? "Linked menu lines" : "แถวเมนูที่มีหลักฐาน"} value={report.linkedLineCount} /></Col>
        <Col xs={12} md={6}><Statistic title={en ? "Accepted pieces with evidence" : "ชิ้นที่รับและมีหลักฐาน"} value={report.acceptedPiecesWithEvidence} /></Col>
        <Col xs={12} md={6}><Statistic title={en ? "Returns touching linked Kiosk lines" : "การคืนที่มีรายการ Kiosk ผูกอยู่"} value={report.kioskLinkedReturnEventCount} /></Col>
        <Col xs={12} md={6}><Statistic title={en ? "Linked Kiosk pieces returned" : "ชิ้น Kiosk ที่คืนและมีหลักฐาน"} value={report.kioskLinkedReturnedPieces} /></Col>
        <Col xs={12} md={6}><Statistic title={en ? "Voids touching linked Kiosk lines" : "การยกเลิกบิลที่มีรายการ Kiosk"} value={report.kioskLinkedVoidEventCount} /></Col>
        <Col xs={12} md={6}><Statistic title={en ? "Return lines missing piece count" : "รายการคืนที่ไม่ทราบจำนวนชิ้น"} value={report.kioskLinkedReturnLinesWithoutPackQty} /></Col>
        <Col xs={12} md={6}><Statistic title={en ? "Paid bills without a Kiosk line link" : "บิลชำระที่ไม่มีลิงก์รายการ Kiosk"} value={report.unattributedBillCount} /></Col>
      </Row>
      <Typography.Paragraph type="secondary" style={{ marginTop: 16 }}>
        {en
          ? "Requests use submission time; bills use POS payment time; returns and voids use return creation time. Ever-paid bills include bills later returned or voided. Proven mixed means Kiosk and another proven source; incomplete evidence is shown separately. A missing Kiosk link does not prove staff entry. Accepted and paid piece counts are before returns. Return events may include other sources; returned pieces include linked lines only. Kiosk net sales, refunds and VAT by source remain unavailable because money, discounts, tax and refunds are not allocated to proven source lines. A dash means source classification migration is unavailable."
          : "คำขอนับตามเวลาส่ง บิลนับตามเวลาชำระที่ POS การคืนและยกเลิกนับตามเวลาเริ่มคืน บิลที่เคยชำระรวมบิลที่คืนหรือยกเลิกภายหลัง บิลผสมที่พิสูจน์ได้หมายถึงมีรายการ Kiosk และรายการจากที่มาอื่นซึ่งมีหลักฐาน ส่วนหลักฐานไม่ครบแสดงแยก การไม่มีลิงก์ Kiosk ไม่ได้พิสูจน์ว่าพนักงานคีย์ จำนวนชิ้นที่รับและชำระยังไม่หักคืน เหตุการณ์คืนอาจมีรายการแหล่งอื่น แต่จำนวนชิ้นคืนแสดงเฉพาะรายการที่ผูก Kiosk ยอดขายสุทธิ เงินคืน และ VAT แยก Kiosk ยังระบุไม่ได้ เพราะยังจัดสรรเงิน ส่วนลด ภาษี และเงินคืนลงแถวต้นทางไม่ได้ เครื่องหมายขีดหมายถึงยังไม่มี migration สำหรับจำแนกที่มา"}
      </Typography.Paragraph>
    </>}
  </Card>;
}
