// =============================================================
// จับ error ระดับ process ที่ไม่มี request ให้ตอบกลับ (Node runtime เท่านั้น)
// -------------------------------------------------------------
// แยกไฟล์ออกจาก instrumentation.ts เพราะ Next build instrumentation ทั้งฝั่ง
// node และ edge · ไฟล์นี้ import pg (ผ่าน writeLog.server) ซึ่ง bundle ฝั่ง edge
// ไม่มี fs/net ให้ — ต้องให้ import อยู่ใน if (NEXT_RUNTIME === "nodejs") เท่านั้น
// webpack ถึงจะตัดทิ้งตอน build edge
//
// error ที่หลุดจาก background task (fire-and-forget: ส่งอีเมล, push ช่องทาง,
// เขียน log, งาน cron ที่ไม่ await) ไม่มี route handler ไหนครอบถึง — เดิมจึงหาย
// ไปกับ stdout หรือทำให้ process ตายเงียบ ๆ
// =============================================================

import { errorEvidenceLabel, errorEvidenceStack, errorEvidenceTrail, safeErrorEvidence } from "@/lib/log/errorEvidence";
import { locateEvidence, writeFaultLine } from "@/lib/log/faultEvidence.server";
import { rememberCrash, reportCrash } from "@/lib/log/processCrash.server";
import { writeLogServer } from "@/lib/log/writeLog.server";
import { startRealtimeOutboxPump } from "@/lib/bms/realtimePump";

startRealtimeOutboxPump();

// A crash the previous process had no time to store.
void reportCrash();

process.on("unhandledRejection", (reason: unknown) => {
  const evidence = safeErrorEvidence(reason);
  const label = errorEvidenceLabel(evidence);
  // Always on stderr: when Postgres is the fault, the row below cannot be written.
  writeFaultLine("process.unhandled_rejection", { error: label, trail: errorEvidenceTrail(evidence) });
  void locateEvidence(evidence).then((located) => writeLogServer("error", "process", "unhandled promise rejection", {
    action: "process.unhandled_rejection",
    errorMessage: label,
    stack: errorEvidenceStack(located),
    faultFrame: located.faultFrame,
    sqlstate: evidence.sqlstate,
  })).catch(() => undefined);
});

// uncaughtExceptionMonitor (ไม่ใช่ uncaughtException) เป็น listener แบบ "ดูอย่างเดียว":
// ไม่กลืน exception และไม่เปลี่ยนว่า process จะตายหรือวิ่งต่อ · Next เองลงทะเบียน
// uncaughtException ในบางโหมด process จึงอาจไม่ตาย ทั้งสองกรณีเก็บหลักฐานได้:
// เขียนไฟล์แบบ synchronous ก่อน แล้วลองบันทึกทันที ถ้าไม่ทัน process รอบใหม่จะรายงานแทน
process.on("uncaughtExceptionMonitor", (error) => {
  rememberCrash(error);
  void reportCrash();
});
