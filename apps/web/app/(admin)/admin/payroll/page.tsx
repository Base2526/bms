"use client";

// Payroll & OT (10.174). The server computes every figure; this page only collects input,
// shows server results and asks for explicit confirmation before each sensitive command.
import { gql, useApolloClient, useQuery } from "@apollo/client";
import { Alert, Button, Card, Checkbox, Empty, Form, Input, InputNumber, Modal, Select, Space, Table, Tabs, Tag, Typography, message } from "antd";
import { DownloadOutlined, ReloadOutlined } from "@ant-design/icons";
import { useMemo, useRef, useState } from "react";
import AdminPageHeader from "@/components/admin/AdminPageHeader";
import { useBmsPermissions } from "@/app/hooks/useBmsPermissions";
import { useI18n } from "@/lib/i18nContext";
import { operatorMessage } from "@/lib/operatorMessage";
import { bangkokDateKey } from "@/lib/date";
import { BLOCKING_PAYROLL_ISSUES, summarizePayrollByBranch, type PayrollIssue } from "@/lib/bms/payrollCalc";
import { payrollLabel } from "@/lib/bms/payrollLabels";

const Q = gql`query PayrollWorkspace($periodMonth:String!,$locationId:ID){bmsPayrollWorkspace(periodMonth:$periodMonth,locationId:$locationId){status data}}`;
const FIELDS = {
  createRule: "bmsCreatePayrollRuleSet", approveRule: "bmsApprovePayrollRuleSet", addRate: "bmsAddPayrollRate", voidRate: "bmsVoidPayrollRate",
  addHoliday: "bmsAddPayrollHoliday", removeHoliday: "bmsRemovePayrollHoliday", recordEntry: "bmsRecordPayrollTimeEntry",
  importRoster: "bmsImportRosterTimeEntries", confirmEntry: "bmsConfirmPayrollTimeEntry", voidEntry: "bmsVoidPayrollTimeEntry",
  computeRun: "bmsComputePayrollRun", approveRun: "bmsApprovePayrollRun", voidRun: "bmsVoidPayrollRun",
} as const;
const MUTATIONS = Object.fromEntries(Object.entries(FIELDS).map(([key, field]) =>
  [key, gql(`mutation Payroll_${field}($input:JSON!){${field}(input:$input){status data}}`)])) as Record<keyof typeof FIELDS, ReturnType<typeof gql>>;

// Bilingual copy as { th, en } pairs, so the admin UI-copy audit sees every string as translated.
const COPY = {
  title: { th: "เงินเดือนและ OT", en: "Payroll & OT" },
  subtitle: { th: "คำนวณยอดก่อนหักจากเวลาทำงานที่ยืนยันแล้ว ตารางกะเป็นแผน ไม่ใช่หลักฐานการทำงาน", en: "Gross pay from confirmed work time. Rosters are a plan, not proof of work." },
  scope: { th: "ระบบคำนวณยอดก่อนหักเท่านั้น ยังไม่รวมประกันสังคม ภาษีหัก ณ ที่จ่าย หรือรายการหักอื่น ไม่ใช่สลิปและไม่โอนเงิน กฎค่าจ้างเป็นนโยบายของร้าน ต้องให้ผู้รับผิดชอบตรวจกับกฎหมายแรงงานก่อนอนุมัติ", en: "BMS calculates gross earnings only. It excludes social security, withholding tax and other deductions, is not a payslip and moves no money. Wage rules are the shop's own policy: a responsible person must check them against labour law before approval." },
  month: { th: "เดือน", en: "Month" },
  branch: { th: "สาขา", en: "Branch" },
  allBranches: { th: "ทุกสาขา", en: "All branches" },
  refresh: { th: "โหลดใหม่", en: "Reload" },
  noAccess: { th: "ไม่มีสิทธิ์ดูข้อมูลเงินเดือน (payroll.view)", en: "You cannot view payroll (payroll.view)" },
  tabRuns: { th: "รอบเงินเดือน", en: "Payroll runs" },
  tabEntries: { th: "เวลาทำงาน", en: "Work time" },
  tabRates: { th: "อัตราค่าจ้างและวันหยุด", en: "Rates & holidays" },
  tabRules: { th: "กฎค่าจ้าง", en: "Wage rules" },
  compute: { th: "คำนวณ/คำนวณใหม่ (ร่าง)", en: "Compute / recompute draft" },
  noRule: { th: "ยังไม่มีกฎค่าจ้างที่อนุมัติ สร้างและอนุมัติที่แท็บกฎค่าจ้างก่อน", en: "No approved wage rule set yet. Create and approve one on the Wage rules tab first." },
  status: { th: "สถานะ", en: "Status" },
  gross: { th: "รวมก่อนหัก", en: "Gross" },
  issues: { th: "ประเด็นที่ต้องแก้", en: "Issues to resolve" },
  approve: { th: "อนุมัติ", en: "Approve" },
  void: { th: "ยกเลิก", en: "Void" },
  exportXlsx: { th: "Excel", en: "Excel" },
  exportPdf: { th: "PDF", en: "PDF" },
  approveRunTitle: { th: "อนุมัติรอบเงินเดือนนี้?", en: "Approve this payroll run?" },
  approveRunBody: { th: "ระบบจะคำนวณซ้ำ ถ้าข้อมูลเปลี่ยนจากร่างจะไม่อนุมัติ หลังอนุมัติเดือนนี้จะถูกล็อกการแก้เวลาทำงาน อัตรา และวันหยุด", en: "BMS recomputes it; if anything changed since the draft it will not approve. After approval this month's work time, rates and holidays are locked." },
  note: { th: "หมายเหตุ", en: "Note" },
  reason: { th: "เหตุผล", en: "Reason" },
  min3: { th: "ต้องกรอกอย่างน้อย 3 ตัวอักษร", en: "Required, at least 3 characters" },
  imported: { th: "นำเข้า", en: "Imported" },
  skipped: { th: "ข้าม", en: "Skipped" },
  employee: { th: "พนักงาน", en: "Employee" },
  basis: { th: "ประเภทค่าจ้าง", en: "Basis" },
  rate: { th: "อัตรา", en: "Rate" },
  regular: { th: "ชม.ปกติ", en: "Regular h" },
  ot: { th: "ชม. OT", en: "OT h" },
  holiday: { th: "ชม.วันหยุด", en: "Holiday h" },
  holidayOt: { th: "ชม. OT วันหยุด", en: "Holiday OT h" },
  unapprovedOt: { th: "OT ไม่อนุมัติ", en: "Unapproved OT" },
  base: { th: "ค่าจ้างฐาน", en: "Base" },
  otPay: { th: "OT", en: "OT" },
  holidayPay: { th: "วันหยุด", en: "Holiday" },
  holidayOtPay: { th: "OT วันหยุด", en: "Holiday OT" },
  date: { th: "วันที่", en: "Date" },
  start: { th: "เริ่ม", en: "Start" },
  end: { th: "เลิก", en: "End" },
  breakMin: { th: "พัก (นาที)", en: "Break (min)" },
  dayType: { th: "ประเภทวัน", en: "Day type" },
  workday: { th: "วันทำงาน", en: "Workday" },
  holidayDay: { th: "วันหยุด", en: "Holiday" },
  autoDayType: { th: "ตามปฏิทินวันหยุด", en: "From holiday calendar" },
  source: { th: "ที่มา", en: "Source" },
  worked: { th: "นาทีทำงาน", en: "Worked min" },
  record: { th: "บันทึกเวลา", en: "Record time" },
  importRoster: { th: "ดึงจากตารางกะ", en: "Import from rosters" },
  importHint: { th: "สร้างรายการ 'รอยืนยัน' จากกะที่เผยแพร่ ผู้รับกะกดรับและจบกะแล้ว ยังต้องมีคนอื่นยืนยันก่อนนำไปคำนวณ", en: "Creates entries awaiting confirmation from published duties the assignee accepted and ended. Someone else must still confirm them before they count." },
  from: { th: "ตั้งแต่", en: "From" },
  to: { th: "ถึง", en: "To" },
  confirm: { th: "ยืนยัน", en: "Confirm" },
  confirmEntryTitle: { th: "ยืนยันเวลาทำงาน", en: "Confirm work time" },
  otApproved: { th: "อนุมัติ OT ของรายการนี้", en: "Approve OT on this entry" },
  confirmHint: { th: "ผู้ยืนยันต้องไม่ใช่เจ้าของเวลา แก้เวลาได้ก่อนยืนยัน ระบบเก็บค่าก่อนแก้ไว้เป็นหลักฐาน", en: "The confirmer cannot be the employee. Times may be corrected before confirming; the original values are kept as evidence." },
  addRate: { th: "เพิ่มอัตรา", en: "Add rate" },
  daily: { th: "รายวัน", en: "Daily" },
  monthly: { th: "รายเดือน", en: "Monthly" },
  effectiveFrom: { th: "มีผลตั้งแต่", en: "Effective from" },
  homeBranch: { th: "สาขาหลัก", en: "Home branch" },
  rateHint: { th: "อัตราเป็นประวัติต่อท้าย เปลี่ยนอัตราให้เพิ่มแถวใหม่พร้อมวันที่มีผล ถ้าใส่ผิดให้ยกเลิกแถวนั้นแล้วเพิ่มใหม่ (ทำได้จนกว่าจะอนุมัติเดือนที่ใช้อัตรานั้น)", en: "Rates are append-only history. To change a rate, add a new row with its effective date. To correct a mistake, void that row and add it again (until a month that uses it is approved)." },
  holidays: { th: "วันหยุดของร้าน", en: "Shop holidays" },
  holidayName: { th: "ชื่อวันหยุด", en: "Holiday name" },
  addHoliday: { th: "เพิ่มวันหยุด", en: "Add holiday" },
  remove: { th: "ลบ", en: "Remove" },
  rules: { th: "ชุดกฎค่าจ้าง", en: "Wage rule sets" },
  newRule: { th: "สร้างชุดกฎใหม่ (ร่าง)", en: "New rule set (draft)" },
  ruleTitle: { th: "ชื่อชุดกฎ", en: "Rule set title" },
  stdHours: { th: "ชั่วโมงมาตรฐาน/วัน", en: "Standard hours/day" },
  divisor: { th: "ตัวหารรายเดือน (วัน)", en: "Monthly divisor (days)" },
  workdayOt: { th: "OT วันทำงาน (เท่า)", en: "Workday OT (x)" },
  holidayMonthly: { th: "ทำงานวันหยุด รายเดือน (ส่วนเพิ่ม, เท่า)", en: "Holiday work, monthly staff (extra, x)" },
  holidayDaily: { th: "ทำงานวันหยุด รายวัน (เท่า)", en: "Holiday work, daily staff (x)" },
  holidayOtMul: { th: "OT วันหยุด (เท่า)", en: "Holiday OT (x)" },
  otReq: { th: "OT ต้องอนุมัติรายรายการ", en: "OT needs per-entry approval" },
  second: { th: "ต้องมีผู้อนุมัติคนที่สอง", en: "Require a second approver" },
  sourceNote: { th: "ที่มาของกฎ (เช่น ข้อบังคับร้าน/คำแนะนำผู้ทำบัญชี)", en: "Rule source (e.g. shop regulation / accountant advice)" },
  reviewNote: { th: "บันทึกผลตรวจ", en: "Review note" },
  approveRuleTitle: { th: "อนุมัติชุดกฎนี้ให้ใช้คำนวณ?", en: "Approve this rule set for calculations?" },
  ruleDefaultsHint: { th: "ค่าเริ่มต้นในฟอร์มเป็นเพียงตัวอย่างให้กรอก ไม่ใช่การรับรองว่าถูกต้องตามกฎหมาย ผู้รับผิดชอบต้องตรวจก่อนอนุมัติ", en: "Form defaults are examples to edit, not a statement of legal compliance. A responsible person must review before approval." },
  save: { th: "บันทึก", en: "Save" },
  cancel: { th: "ยกเลิก", en: "Cancel" },
  ok: { th: "สำเร็จ", en: "Done" },
  none: { th: "ยังไม่มีข้อมูล", en: "No data yet" },
  lines: { th: "รายพนักงาน", en: "By employee" },
  truncated: { th: "แสดงสูงสุด 2,000 รายการ", en: "Showing at most 2,000 entries" },
  failed: { th: "ทำรายการไม่สำเร็จ", en: "Action failed" },
  loadFailed: { th: "โหลดข้อมูลเงินเดือนไม่สำเร็จ", en: "Could not load payroll" },
  retry: { th: "ลองใหม่", en: "Try again" },
  otCol: { th: "OT", en: "OT" },
  byBranch: { th: "สรุปตามสาขาหลักของพนักงาน", en: "Summary by employees' home branch" },
  branchCol: { th: "สาขา", en: "Branch" },
  employeesCol: { th: "พนักงาน", en: "Employees" },
  noHomeBranch: { th: "ไม่ระบุสาขา", en: "No home branch" },
  byBranchNote: { th: "นับพนักงานครั้งเดียวที่สาขาตามอัตราค่าจ้าง แม้จะไปทำกะที่สาขาอื่น", en: "Each employee counts once, under the branch on their pay rate, even if they worked shifts elsewhere." },
} as const;
const ERROR_COPY: Record<string, { th: string; en: string }> = {
  BLOCKING_ISSUES: { th: "ยังมีประเด็นที่ต้องแก้ก่อนอนุมัติ", en: "Resolve the blocking issues before approving" },
  BRANCH_FORBIDDEN: { th: "คุณไม่มีสิทธิ์ในสาขานี้", en: "You do not have access to this branch" },
  BRANCH_NOT_FOUND: { th: "ไม่พบสาขา", en: "Branch not found" },
  CONFIRMATION_REQUIRED: { th: "ต้องยืนยันก่อนดำเนินการ", en: "Confirmation is required" },
  CURRENCY_NOT_CONFIGURED: { th: "ยังไม่ได้ตั้งสกุลเงินของร้าน ตั้งที่เมนู 'ข้อมูลร้าน + ช่องทาง + AI' แล้วคำนวณใหม่", en: "The shop currency is not set. Set it under Store settings, then compute again" },
  EMPLOYEE_NOT_FOUND: { th: "ไม่พบพนักงาน", en: "Employee not found" },
  ENTRY_OVERLAP: { th: "เวลาทับกับรายการอื่นของพนักงานคนนี้", en: "This overlaps another entry for the same person" },
  INVALID_INPUT: { th: "ข้อมูลไม่ถูกต้อง", en: "Invalid input" },
  INVALID_STATE: { th: "สถานะปัจจุบันทำรายการนี้ไม่ได้", en: "Not allowed in the current status" },
  INVALID_TIME: { th: "เวลาเริ่ม/สิ้นสุดไม่ถูกต้อง (ไม่เกิน 24 ชม.)", en: "Invalid start/end time (24 h at most)" },
  NOT_FOUND: { th: "ไม่พบรายการ", en: "Not found" },
  NO_APPROVED_RULE_SET: { th: "ยังไม่มีกฎค่าจ้างที่อนุมัติ", en: "No approved wage rules yet" },
  OVERLAPPING_RUN_SCOPE: { th: "มีรอบของเดือนนี้ที่ขอบเขตสาขาทับกันอยู่", en: "A run for this month already covers an overlapping branch scope" },
  PERIOD_LOCKED: { th: "เดือนนี้อนุมัติแล้ว ยกเลิกรอบก่อนแก้ไข", en: "This month is approved; void the run before changing it" },
  RANGE_TOO_LONG: { th: "ช่วงวันที่ยาวเกินไป", en: "Date range is too long" },
  RECOMPUTE_REQUIRED: { th: "ข้อมูลเปลี่ยนหลังคำนวณ กดคำนวณใหม่ก่อน", en: "Inputs changed since computing; recompute first" },
  RULE_SET_NOT_APPROVED: { th: "กฎค่าจ้างยังไม่อนุมัติ", en: "The wage rules are not approved" },
  SECOND_APPROVER_REQUIRED: { th: "ต้องให้อีกคนเป็นผู้อนุมัติ", en: "Someone else must approve" },
  SELF_CONFIRMATION_FORBIDDEN: { th: "ยืนยันเวลาทำงานของตัวเองไม่ได้", en: "You cannot confirm your own time" },
  STALE: { th: "ข้อมูลถูกแก้ไปแล้ว โหลดใหม่แล้วลองอีกครั้ง", en: "Changed by someone else; reload and try again" },
  WORK_DATE_CHANGED: { th: "การแก้เวลาเปลี่ยนวันที่ทำงาน ให้ยกเลิกแล้วบันทึกใหม่", en: "The correction changes the work date; void and record again" },
  CONFLICT: { th: "มีรายการซ้ำอยู่แล้ว", en: "A matching record already exists" },
  FORBIDDEN: { th: "ไม่มีสิทธิ์", en: "Not permitted" },
};
type Copy = { [K in keyof typeof COPY]: string };
const copyFor = (lang: string): Copy => Object.fromEntries(Object.entries(COPY).map(([k, v]) => [k, lang === "en" ? v.en : v.th])) as Copy;

const money = (minor: string | null | undefined) => {
  if (minor == null) return "—";
  const v = BigInt(minor);
  return `${(v / 100n).toLocaleString()}.${String(v % 100n).padStart(2, "0")}`;
};
const hours = (minutes: number) => (minutes / 60).toFixed(2);
const bkk = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "Asia/Bangkok", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const toIso = (local: string) => `${local}:00+07:00`;
const uuid = () => crypto.randomUUID();
const statusColor: Record<string, string> = { DRAFT: "gold", APPROVED: "green", VOID: "default", RECORDED: "blue", CONFIRMED: "green", RETIRED: "default" };

export default function PayrollPage() {
  const { lang, t } = useI18n();
  const T = copyFor(lang);
  const { can, loading: permLoading } = useBmsPermissions();
  const canView = can("payroll.view"), canManage = can("payroll.manage"), canApprove = can("payroll.approve");
  const [periodMonth, setPeriodMonth] = useState(bangkokDateKey().slice(0, 7));
  const [locationId, setLocationId] = useState<string | null>(null);
  const ws = useQuery(Q, { variables: { periodMonth, locationId }, skip: permLoading || !canView, fetchPolicy: "network-only" });
  const data = ws.data?.bmsPayrollWorkspace?.status === "OK" ? ws.data.bmsPayrollWorkspace.data : null;
  const client = useApolloClient();
  // A failed reload is shown by ws.error; it must not read as a failed command.
  const reload = () => ws.refetch().then(() => undefined, () => undefined);
  // The ref blocks a second click before React re-renders the disabled buttons.
  const inFlight = useRef(false);
  // The running command: only its own button spins, every other command waits.
  const [busy, setBusy] = useState<keyof typeof FIELDS | null>(null);
  const exec = async (key: keyof typeof FIELDS, input: object) => {
    if (inFlight.current) return null;
    inFlight.current = true; setBusy(key);
    try {
      const result = await client.mutate({ mutation: MUTATIONS[key], variables: { input } });
      const payload = (result.data as any)?.[FIELDS[key]];
      if (payload?.status !== "OK") {
        const code = String(payload?.status ?? "");
        message.error(ERROR_COPY[code]?.[lang === "en" ? "en" : "th"] ?? `${T.failed} (${code})`);
        return null;
      }
      message.success(T.ok); await reload(); return payload.data ?? {};
    } catch (error) { message.error(operatorMessage(error, t, "write")); return null; }
    finally { inFlight.current = false; setBusy(null); }
  };
  const employeeName = useMemo(() => new Map<string, string>((data?.employees ?? []).map((e: any) => [e.id, e.name])), [data]);
  const branchName = useMemo(() => new Map<string, string>((data?.locations ?? []).map((l: any) => [l.id, l.name])), [data]);
  const approvedRule = data?.ruleSets?.find((r: any) => r.status === "APPROVED");

  const [entryForm] = Form.useForm();
  const [importForm] = Form.useForm();
  const [confirming, setConfirming] = useState<any>(null);
  const [confirmForm] = Form.useForm();
  const [rateForm] = Form.useForm();
  const [holidayForm] = Form.useForm();
  const [ruleForm] = Form.useForm();

  if (permLoading) return <Card loading />;
  // Not an Alert: dismissing it would leave a blank page with no reason.
  if (!canView) return <Card title={T.title}><Empty description={T.noAccess} /></Card>;

  const loadStatus = String(ws.data?.bmsPayrollWorkspace?.status ?? "");
  const exportHref = (runId: string, format: string) => `/api/bms/payroll/runs/${runId}/export?format=${format}&lang=${lang === "en" ? "en" : "th"}`;
  const label = (code: string | null | undefined) => payrollLabel(code, lang === "en" ? "en" : "th");
  // The server requires 3+ characters for every note and reason. The dialog closes only once saved,
  // so what was typed survives a too-short note or a server refusal.
  const notePrompt = (args: { title: string; field: string; okText: string; maxLength: number; body?: string; submit: (text: string) => Promise<unknown> }) => {
    let value = "", busy = false;
    Modal.confirm({ title: args.title, okText: args.okText, cancelText: T.cancel,
      content: <Space direction="vertical" style={{ width: "100%" }}>
        {args.body && <Typography.Text>{args.body}</Typography.Text>}
        <Input.TextArea aria-label={args.field} maxLength={args.maxLength} placeholder={`${args.field} — ${T.min3}`} onChange={e => { value = e.target.value; }} />
      </Space>,
      onOk: close => {
        if (busy) return;
        if (value.trim().length < 3) { message.warning(`${args.field}: ${T.min3}`); return; }
        busy = true;
        void args.submit(value.trim()).then(saved => { busy = false; if (saved) close(); });
      } });
  };
  const reasonPrompt = (title: string, submit: (reason: string) => Promise<unknown>) =>
    notePrompt({ title, field: T.reason, okText: T.confirm, maxLength: 300, submit });

  const runsTab = (
    <Space direction="vertical" style={{ width: "100%" }}>
      {!approvedRule && <Alert closable type="warning" showIcon message={T.noRule} />}
      {canManage && <Button type="primary" loading={busy === "computeRun"} disabled={!approvedRule || !!busy} onClick={() => exec("computeRun", { periodMonth, locationId, requestKey: uuid() })}>{T.compute}</Button>}
      {(data?.runs ?? []).length === 0 && <Empty description={T.none} />}
      {(data?.runs ?? []).map((run: any) => (
        <Card key={run.id} size="small" styles={{ header: { flexWrap: "wrap" }, title: { whiteSpace: "normal", minWidth: 240 } }} title={<Space wrap>
          <Tag color={statusColor[run.status]}>{label(run.status)}</Tag>
          <span>{run.periodMonth} · {run.locationId ? branchName.get(run.locationId) ?? run.locationId : T.allBranches}</span>
          <span>{T.gross}: {run.currency} {money(run.grossMinor)}</span>
          {run.blockingIssueCount > 0 && <Tag color="red">{T.issues}: {run.blockingIssueCount}</Tag>}
        </Space>} extra={<Space wrap>
          <Button size="small" icon={<DownloadOutlined />} href={exportHref(run.id, "xlsx")}>{T.exportXlsx}</Button>
          <Button size="small" icon={<DownloadOutlined />} href={exportHref(run.id, "pdf")}>{T.exportPdf}</Button>
          {canApprove && run.status === "DRAFT" && <Button size="small" type="primary" disabled={run.blockingIssueCount > 0} onClick={() => notePrompt({
            title: T.approveRunTitle, body: T.approveRunBody, field: T.note, okText: T.approve, maxLength: 500,
            submit: approvalNote => exec("approveRun", { runId: run.id, expectedVersion: run.version, approvalNote, confirmed: true }) })}>{T.approve}</Button>}
          {canApprove && run.status !== "VOID" && <Button size="small" danger onClick={() =>
            reasonPrompt(T.void, reason => exec("voidRun", { runId: run.id, reason, confirmed: true }))}>{T.void}</Button>}
        </Space>}>
          <Table size="small" rowKey="userId" pagination={false} scroll={{ x: 1100 }} dataSource={run.result?.lines ?? []} columns={[
            { title: T.employee, dataIndex: "name" },
            { title: T.branchCol, dataIndex: "locationId", render: (v: string | null) => v ? branchName.get(v) ?? v : "—" },
            { title: T.basis, dataIndex: "payBasis", render: (v: string | null) => v === "DAILY" ? T.daily : v === "MONTHLY" ? T.monthly : "—" },
            { title: T.rate, dataIndex: "rateMinor", align: "right", render: money },
            { title: T.regular, dataIndex: "regularMinutes", align: "right", render: hours },
            { title: T.ot, dataIndex: "workdayOtMinutes", align: "right", render: hours },
            { title: T.holiday, dataIndex: "holidayMinutes", align: "right", render: hours },
            { title: T.holidayOt, dataIndex: "holidayOtMinutes", align: "right", render: hours },
            { title: T.unapprovedOt, dataIndex: "unapprovedOtMinutes", align: "right", render: hours },
            { title: T.base, dataIndex: "baseMinor", align: "right", render: money },
            { title: T.otPay, dataIndex: "workdayOtMinor", align: "right", render: money },
            { title: T.holidayPay, dataIndex: "holidayMinor", align: "right", render: money },
            { title: T.holidayOtPay, dataIndex: "holidayOtMinor", align: "right", render: money },
            { title: T.gross, dataIndex: "grossMinor", align: "right", render: (v: string) => <b>{money(v)}</b> },
            { title: T.issues, dataIndex: "issues", render: (v: string[]) => v.map(i => <Tag key={i} color={BLOCKING_PAYROLL_ISSUES.includes(i as PayrollIssue) ? "red" : "orange"}>{label(i)}</Tag>) },
          ]} />
          {(run.result?.lines?.length ?? 0) > 0 && <>
            <Typography.Title level={5} style={{ marginTop: 16 }}>{T.byBranch}</Typography.Title>
            <Typography.Text type="secondary">{T.byBranchNote}</Typography.Text>
            <Table size="small" style={{ marginTop: 8 }} rowKey={(r: any) => r.locationId ?? "none"} pagination={false} scroll={{ x: 640 }}
              dataSource={summarizePayrollByBranch(run.result)} columns={[
                { title: T.branchCol, dataIndex: "locationId", render: (v: string | null) => v ? branchName.get(v) ?? v : T.noHomeBranch },
                { title: T.employeesCol, dataIndex: "employees", align: "right" },
                { title: T.regular, dataIndex: "regularMinutes", align: "right", render: hours },
                { title: T.ot, dataIndex: "workdayOtMinutes", align: "right", render: hours },
                { title: T.holiday, dataIndex: "holidayMinutes", align: "right", render: hours },
                { title: T.unapprovedOt, dataIndex: "unapprovedOtMinutes", align: "right", render: hours },
                { title: T.gross, dataIndex: "grossMinor", align: "right", render: (v: string) => <b>{money(v)}</b> },
              ]} />
          </>}
        </Card>
      ))}
    </Space>
  );

  const entriesTab = (
    <Space direction="vertical" style={{ width: "100%" }}>
      {canManage && <Card size="small" title={T.record}>
        <Form form={entryForm} layout="vertical" onFinish={v => exec("recordEntry", { userId: v.userId, locationId: v.locationId,
          startedAt: toIso(v.startedAt), endedAt: toIso(v.endedAt), breakMinutes: v.breakMinutes ?? 0, dayType: v.dayType ?? null, note: v.note ?? null })
          .then(ok => ok && entryForm.resetFields())}>
          <Space wrap align="start">
          <Form.Item name="userId" label={T.employee} rules={[{ required: true }]}><Select showSearch optionFilterProp="label" style={{ width: 180 }} placeholder={T.employee}
            options={(data?.employees ?? []).map((e: any) => ({ value: e.id, label: e.name }))} /></Form.Item>
          <Form.Item name="locationId" label={T.branch} rules={[{ required: true }]}><Select style={{ width: 160 }} placeholder={T.branch}
            options={(data?.locations ?? []).map((l: any) => ({ value: l.id, label: l.name }))} /></Form.Item>
          <Form.Item name="startedAt" label={T.start} rules={[{ required: true }]}><Input type="datetime-local" aria-label={T.start} /></Form.Item>
          <Form.Item name="endedAt" label={T.end} rules={[{ required: true }]}><Input type="datetime-local" aria-label={T.end} /></Form.Item>
          <Form.Item name="breakMinutes" label={T.breakMin}><InputNumber min={0} max={720} placeholder={T.breakMin} /></Form.Item>
          <Form.Item name="dayType" label={T.dayType}><Select allowClear style={{ width: 170 }} placeholder={T.autoDayType}
            options={[{ value: "WORKDAY", label: T.workday }, { value: "HOLIDAY", label: T.holidayDay }]} /></Form.Item>
          <Form.Item name="note" label={T.note}><Input maxLength={300} placeholder={T.note} /></Form.Item>
          <Form.Item label=" " colon={false}><Button htmlType="submit" type="primary" loading={busy === "recordEntry"} disabled={!!busy}>{T.save}</Button></Form.Item>
          </Space>
        </Form>
      </Card>}
      {canManage && <Card size="small" title={T.importRoster}>
        <Typography.Paragraph type="secondary">{T.importHint}</Typography.Paragraph>
        <Form form={importForm} layout="vertical" onFinish={async v => {
          const result = await exec("importRoster", { locationId: v.locationId, fromDate: v.fromDate, toDate: v.toDate });
          if (result) message.info([`${T.imported} ${result.created}`, ...(result.skipped ?? []).map((s: any) => `${T.skipped} ${s.count}: ${label(s.reason)}`)].join(" · "));
        }}>
          <Space wrap align="start">
          <Form.Item name="locationId" label={T.branch} rules={[{ required: true }]}><Select style={{ width: 160 }} placeholder={T.branch}
            options={(data?.locations ?? []).map((l: any) => ({ value: l.id, label: l.name }))} /></Form.Item>
          <Form.Item name="fromDate" label={T.from} rules={[{ required: true }]}><Input type="date" aria-label={T.from} /></Form.Item>
          <Form.Item name="toDate" label={T.to} rules={[{ required: true }]}><Input type="date" aria-label={T.to} /></Form.Item>
          <Form.Item label=" " colon={false}><Button htmlType="submit" loading={busy === "importRoster"} disabled={!!busy}>{T.importRoster}</Button></Form.Item>
          </Space>
        </Form>
      </Card>}
      {data?.entriesTruncated && <Alert closable type="info" message={T.truncated} />}
      <Table size="small" rowKey="id" dataSource={data?.entries ?? []} scroll={{ x: 1000 }} columns={[
        { title: T.date, dataIndex: "workDate" },
        { title: T.employee, dataIndex: "userName" },
        { title: T.branch, dataIndex: "locationId", render: (v: string) => branchName.get(v) ?? v },
        { title: T.start, dataIndex: "startedAt", render: bkk },
        { title: T.end, dataIndex: "endedAt", render: bkk },
        { title: T.breakMin, dataIndex: "breakMinutes", align: "right" },
        { title: T.worked, dataIndex: "workedMinutes", align: "right" },
        { title: T.dayType, dataIndex: "dayType", render: (v: string) => v === "HOLIDAY" ? <Tag color="purple">{T.holidayDay}</Tag> : T.workday },
        { title: T.otCol, dataIndex: "otApproved", render: (v: boolean) => v ? <Tag color="green">✓</Tag> : null },
        { title: T.source, dataIndex: "source", render: label },
        { title: T.status, dataIndex: "status", render: (v: string) => <Tag color={statusColor[v]}>{label(v)}</Tag> },
        { title: "", key: "actions", fixed: "right", width: 170, render: (_: unknown, row: any) => canManage && <Space>
          {row.status === "RECORDED" && <Button size="small" type="primary" onClick={() => { setConfirming(row); confirmForm.setFieldsValue({ otApproved: false,
            breakMinutes: row.breakMinutes, dayType: row.dayType, note: row.note }); }}>{T.confirm}</Button>}
          {row.status !== "VOID" && <Button size="small" danger onClick={() => reasonPrompt(T.void, reason => exec("voidEntry", { entryId: row.id, reason, confirmed: true }))}>{T.void}</Button>}
        </Space> },
      ]} />
      <Modal open={!!confirming} title={T.confirmEntryTitle} okText={T.confirm} cancelText={T.cancel} confirmLoading={busy === "confirmEntry"} onCancel={() => setConfirming(null)}
        onOk={async () => {
          const v = await confirmForm.validateFields();
          const ok = await exec("confirmEntry", { entryId: confirming.id, expectedVersion: confirming.version, otApproved: v.otApproved === true,
            breakMinutes: v.breakMinutes, dayType: v.dayType, note: v.note ?? null, confirmed: true });
          if (ok) setConfirming(null);
        }}>
        {confirming && <Space direction="vertical" style={{ width: "100%" }}>
          <Typography.Text>{confirming.userName} · {bkk(confirming.startedAt)} – {bkk(confirming.endedAt)}</Typography.Text>
          <Alert closable type="info" message={T.confirmHint} />
          <Form form={confirmForm} layout="vertical">
            <Form.Item name="breakMinutes" label={T.breakMin}><InputNumber min={0} max={720} /></Form.Item>
            <Form.Item name="dayType" label={T.dayType}><Select options={[{ value: "WORKDAY", label: T.workday }, { value: "HOLIDAY", label: T.holidayDay }]} /></Form.Item>
            <Form.Item name="otApproved" valuePropName="checked"><Checkbox>{T.otApproved}</Checkbox></Form.Item>
            <Form.Item name="note" label={T.note}><Input maxLength={300} /></Form.Item>
          </Form>
        </Space>}
      </Modal>
    </Space>
  );

  const ratesTab = (
    <Space direction="vertical" style={{ width: "100%" }}>
      <Typography.Paragraph type="secondary">{T.rateHint}</Typography.Paragraph>
      {canManage && <Form form={rateForm} layout="vertical" onFinish={v => exec("addRate", { ...v, rate: String(v.rate) }).then(ok => ok && rateForm.resetFields())}>
        <Space wrap align="start">
        <Form.Item name="userId" label={T.employee} rules={[{ required: true }]}><Select showSearch optionFilterProp="label" style={{ width: 180 }} placeholder={T.employee}
          options={(data?.employees ?? []).map((e: any) => ({ value: e.id, label: e.name }))} /></Form.Item>
        <Form.Item name="locationId" label={T.homeBranch} rules={[{ required: true }]}><Select style={{ width: 160 }} placeholder={T.homeBranch}
          options={(data?.locations ?? []).map((l: any) => ({ value: l.id, label: l.name }))} /></Form.Item>
        <Form.Item name="payBasis" label={T.basis} rules={[{ required: true }]}><Select style={{ width: 120 }} placeholder={T.basis}
          options={[{ value: "DAILY", label: T.daily }, { value: "MONTHLY", label: T.monthly }]} /></Form.Item>
        <Form.Item name="rate" label={T.rate} rules={[{ required: true }]}><InputNumber min={0.01} step={0.01} precision={2} placeholder={T.rate} /></Form.Item>
        <Form.Item name="effectiveFrom" label={T.effectiveFrom} rules={[{ required: true }]}><Input type="date" aria-label={T.effectiveFrom} /></Form.Item>
        <Form.Item name="note" label={T.note}><Input maxLength={300} placeholder={T.note} /></Form.Item>
        <Form.Item label=" " colon={false}><Button htmlType="submit" type="primary" loading={busy === "addRate"} disabled={!!busy}>{T.addRate}</Button></Form.Item>
        </Space>
      </Form>}
      <Table size="small" rowKey="id" pagination={false} dataSource={data?.rates ?? []} columns={[
        { title: T.employee, dataIndex: "userId", render: (v: string) => employeeName.get(v) ?? v },
        { title: T.homeBranch, dataIndex: "locationId", render: (v: string) => branchName.get(v) ?? v },
        { title: T.basis, dataIndex: "payBasis", render: (v: string) => v === "DAILY" ? T.daily : T.monthly },
        { title: T.rate, dataIndex: "rateMinor", align: "right", render: money },
        { title: T.effectiveFrom, dataIndex: "effectiveFrom" },
        { title: T.note, dataIndex: "note" },
        ...(canManage ? [{ title: "", key: "void", render: (_: unknown, row: any) => <Button size="small" danger disabled={!!busy}
          onClick={() => reasonPrompt(T.void, reason => exec("voidRate", { rateId: row.id, reason, confirmed: true }))}>{T.void}</Button> }] : []),
      ]} />
      <Card size="small" title={T.holidays}>
        {canManage && <Form form={holidayForm} layout="vertical" onFinish={v => exec("addHoliday", { holidayDate: v.holidayDate, name: v.name,
          locationId: v.locationId ?? null }).then(ok => ok && holidayForm.resetFields())}>
          <Space wrap align="start">
          <Form.Item name="holidayDate" label={T.date} rules={[{ required: true }]}><Input type="date" aria-label={T.date} /></Form.Item>
          <Form.Item name="name" label={T.holidayName} rules={[{ required: true }]}><Input maxLength={120} placeholder={T.holidayName} /></Form.Item>
          <Form.Item name="locationId" label={T.branch}><Select allowClear style={{ width: 160 }} placeholder={T.allBranches}
            options={(data?.locations ?? []).map((l: any) => ({ value: l.id, label: l.name }))} /></Form.Item>
          <Form.Item label=" " colon={false}><Button htmlType="submit" loading={busy === "addHoliday"} disabled={!!busy}>{T.addHoliday}</Button></Form.Item>
          </Space>
        </Form>}
        <Table size="small" rowKey="id" pagination={false} dataSource={data?.holidays ?? []} columns={[
          { title: T.date, dataIndex: "holidayDate" }, { title: T.holidayName, dataIndex: "name" },
          { title: T.branch, dataIndex: "locationId", render: (v: string | null) => v ? branchName.get(v) ?? v : T.allBranches },
          { title: "", key: "x", render: (_: unknown, row: any) => canManage && <Button size="small" danger disabled={!!busy} onClick={() => exec("removeHoliday", { holidayId: row.id })}>{T.remove}</Button> },
        ]} />
      </Card>
    </Space>
  );

  const rulesTab = (
    <Space direction="vertical" style={{ width: "100%" }}>
      {canManage && <Card size="small" title={T.newRule}>
        <Alert closable type="warning" showIcon message={T.ruleDefaultsHint} style={{ marginBottom: 12 }} />
        <Form form={ruleForm} layout="vertical" initialValues={{ stdHours: 8, divisor: 30, workdayOt: 1.5, holidayMonthly: 1, holidayDaily: 2,
          holidayOt: 3, otRequiresApproval: true, requireSecondApprover: true }} onFinish={v => exec("createRule", {
          title: v.title, sourceNote: v.sourceNote, requireSecondApprover: v.requireSecondApprover === true,
          rules: { standardMinutesPerDay: Math.round(v.stdHours * 60), monthlyDivisorDays: v.divisor, workdayOtBps: Math.round(v.workdayOt * 10000),
            holidayWorkMonthlyBps: Math.round(v.holidayMonthly * 10000), holidayWorkDailyBps: Math.round(v.holidayDaily * 10000),
            holidayOtBps: Math.round(v.holidayOt * 10000), otRequiresApproval: v.otRequiresApproval === true } }).then(ok => ok && ruleForm.resetFields())}>
          <Space wrap align="start">
            <Form.Item name="title" label={T.ruleTitle} rules={[{ required: true, min: 3 }]}><Input maxLength={120} style={{ width: 240 }} /></Form.Item>
            <Form.Item name="stdHours" label={T.stdHours}><InputNumber min={1} max={12} step={0.5} /></Form.Item>
            <Form.Item name="divisor" label={T.divisor}><InputNumber min={20} max={31} /></Form.Item>
            <Form.Item name="workdayOt" label={T.workdayOt}><InputNumber min={1} max={5} step={0.25} /></Form.Item>
            <Form.Item name="holidayMonthly" label={T.holidayMonthly}><InputNumber min={0} max={5} step={0.25} /></Form.Item>
            <Form.Item name="holidayDaily" label={T.holidayDaily}><InputNumber min={1} max={5} step={0.25} /></Form.Item>
            <Form.Item name="holidayOt" label={T.holidayOtMul}><InputNumber min={1} max={5} step={0.25} /></Form.Item>
          </Space>
          <Form.Item name="otRequiresApproval" valuePropName="checked"><Checkbox>{T.otReq}</Checkbox></Form.Item>
          <Form.Item name="requireSecondApprover" valuePropName="checked"><Checkbox>{T.second}</Checkbox></Form.Item>
          <Form.Item name="sourceNote" label={T.sourceNote} rules={[{ required: true, min: 3 }]}><Input.TextArea maxLength={500} /></Form.Item>
          <Button htmlType="submit" type="primary" loading={busy === "createRule"} disabled={!!busy}>{T.save}</Button>
        </Form>
      </Card>}
      <Table size="small" rowKey="id" pagination={false} dataSource={data?.ruleSets ?? []} columns={[
        { title: "v", dataIndex: "version" }, { title: T.ruleTitle, dataIndex: "title" },
        { title: T.status, dataIndex: "status", render: (v: string) => <Tag color={statusColor[v]}>{label(v)}</Tag> },
        { title: T.stdHours, dataIndex: "standardMinutesPerDay", render: (v: number) => hours(v) },
        { title: T.workdayOt, dataIndex: "workdayOtBps", render: (v: number) => (v / 10000).toFixed(2) },
        { title: T.holidayDaily, dataIndex: "holidayWorkDailyBps", render: (v: number) => (v / 10000).toFixed(2) },
        { title: T.holidayOtMul, dataIndex: "holidayOtBps", render: (v: number) => (v / 10000).toFixed(2) },
        { title: T.sourceNote, dataIndex: "sourceNote" }, { title: T.reviewNote, dataIndex: "reviewNote" },
        { title: "", key: "x", render: (_: unknown, row: any) => canApprove && row.status === "DRAFT" && <Button size="small" type="primary" onClick={() => notePrompt({
          title: T.approveRuleTitle, field: T.reviewNote, okText: T.approve, maxLength: 500,
          submit: reviewNote => exec("approveRule", { ruleSetId: row.id, reviewNote, confirmed: true }) })}>{T.approve}</Button> },
      ]} />
    </Space>
  );

  return (
    <div>
      <AdminPageHeader title={<div><Typography.Title level={3} style={{ margin: 0 }}>{T.title}</Typography.Title><Typography.Text type="secondary">{T.subtitle}</Typography.Text></div>} />
      <Alert closable type="info" showIcon message={T.scope} style={{ marginBottom: 12 }} />
      <Space wrap style={{ marginBottom: 12 }}>
        <Input type="month" value={periodMonth} aria-label={T.month} onChange={e => e.target.value && setPeriodMonth(e.target.value)} />
        <Select style={{ width: 200 }} value={locationId ?? "__all"} onChange={v => setLocationId(v === "__all" ? null : v)} options={[
          ...(data?.allBranchesAllowed !== false ? [{ value: "__all", label: T.allBranches }] : []),
          ...(data?.locations ?? []).map((l: any) => ({ value: l.id, label: l.name }))]} />
        <Button icon={<ReloadOutlined />} onClick={() => void reload()} loading={ws.loading}>{T.refresh}</Button>
      </Space>
      {/* Without data the tabs would claim "no rules" and "no entries", which nobody has checked. */}
      {!data ? ws.loading ? <Card loading /> : <Card title={T.loadFailed}>
        <Empty description={ws.error ? operatorMessage(ws.error, t, "read") : ERROR_COPY[loadStatus]?.[lang === "en" ? "en" : "th"] ?? loadStatus}>
          <Button type="primary" onClick={() => void reload()}>{T.retry}</Button></Empty>
      </Card> : <Tabs items={[
        { key: "runs", label: T.tabRuns, children: runsTab },
        { key: "entries", label: T.tabEntries, children: entriesTab },
        { key: "rates", label: T.tabRates, children: ratesTab },
        { key: "rules", label: T.tabRules, children: rulesTab },
      ]} />}
    </div>
  );
}
