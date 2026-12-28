// Operator wording for payroll codes, shared by /admin/payroll and the Excel/PDF export so the
// screen and the file never describe the same status differently. An unknown code shows as itself.
const LABELS: Record<string, { th: string; en: string }> = {
  DRAFT: { th: "ร่าง", en: "Draft" },
  APPROVED: { th: "อนุมัติแล้ว", en: "Approved" },
  RETIRED: { th: "เลิกใช้", en: "Retired" },
  VOID: { th: "ยกเลิกแล้ว", en: "Void" },
  RECORDED: { th: "รอยืนยัน", en: "Awaiting confirmation" },
  CONFIRMED: { th: "ยืนยันแล้ว", en: "Confirmed" },
  MANUAL: { th: "บันทึกเอง", en: "Manual" },
  ROSTER: { th: "นำเข้าจากกะ", en: "From roster" },
  DAILY: { th: "รายวัน", en: "Daily" },
  MONTHLY: { th: "รายเดือน", en: "Monthly" },
  NO_RATE: { th: "ยังไม่มีอัตราค่าจ้าง", en: "No pay rate" },
  RATE_CHANGED_IN_PERIOD: { th: "อัตราเปลี่ยนกลางเดือน", en: "Rate changed mid-month" },
  UNCONFIRMED_ENTRIES: { th: "มีเวลาทำงานรอยืนยัน", en: "Unconfirmed work time" },
  OT_NOT_APPROVED: { th: "มี OT ที่ไม่ได้อนุมัติ (ไม่จ่าย)", en: "Unapproved OT (unpaid)" },
  NO_TIME_RECORDED: { th: "ไม่มีเวลาทำงานเดือนนี้ (จ่ายเต็มเดือน ตรวจว่ายังทำงานอยู่)", en: "No work time this month (full salary; check they still work here)" },
  HOLIDAY_PAID_AS_WORKDAY: { th: "มีวันหยุดที่คิดเป็นวันทำงาน (ยกเลิกแล้วบันทึกเวลาใหม่ถ้าไม่ถูก)", en: "A holiday is paid as a workday (void and record the time again if wrong)" },
  MORE_SHIFTS_REMAIN: { th: "ยังมีกะเหลืออีก กดดึงอีกครั้ง", en: "More shifts remain; import again" },
  INVALID_ENTRY_TIME: { th: "เวลาทำงานไม่ถูกต้อง", en: "Invalid work time" },
  NO_OVERLAP_WITH_PLAN: { th: "เวลาจริงไม่ตรงกับกะ", en: "Actual time does not match the shift" },
  ASSIGNEE_NOT_EMPLOYEE: { th: "ผู้รับกะไม่ใช่พนักงานของร้าน", en: "Assignee is not an employee" },
  PERIOD_LOCKED: { th: "เดือนนี้อนุมัติแล้ว", en: "Month already approved" },
  ENTRY_OVERLAP: { th: "เวลาทับรายการเดิม", en: "Overlaps an existing entry" },
};

export const payrollLabel = (code: string | null | undefined, language: "th" | "en") =>
  code ? LABELS[code]?.[language] ?? code : "";
