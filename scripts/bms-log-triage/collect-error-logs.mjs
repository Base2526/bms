// =============================================================
// BMS daily log triage — collector
// -------------------------------------------------------------
// อ่าน error จาก system_logs + เหตุการณ์จากเครื่องใน bms_support_events (24 ชม.ล่าสุด)
// → จัดกลุ่มตามหลักฐาน เรียงตามผลกระทบ → ปิดบัง secret/PII → เขียน bms-log-report.md
// อ่านไม่ได้ (ตาราง/คอลัมน์/สิทธิ์ขาด) = exit 1 เสมอ ไม่เขียนว่า "ไม่พบ error"
// ตั้ง output has_errors ให้ workflow ตัดสินใจว่าจะเรียก AI ต่อไหม
//
// ENV:
//   BMS_LOG_DATABASE_URL  (จำเป็น) — แนะนำ user แบบ READ-ONLY
//   LOG_WINDOW_HOURS      (default 24)
//   LOG_MAX_GROUPS        (default 30)  — คุมขนาด report / ค่า token
// รัน: node scripts/bms-log-triage/collect-error-logs.mjs
// =============================================================

import { execFileSync } from "node:child_process";
import { writeFileSync, appendFileSync } from "node:fs";
import pg from "pg";
import { collectReportData, SourceUnreadableError } from "./report-data.mjs";
import { formatLogReport } from "./report-format.mjs";

const url = process.env.BMS_LOG_DATABASE_URL;
if (!url) {
  console.error("❌ missing BMS_LOG_DATABASE_URL");
  process.exit(1);
}
function boundedInt(raw, fallback, max) {
  const value = raw == null || raw === "" ? fallback : Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > max) {
    throw new Error(`Invalid log collector limit (must be 1..${max})`);
  }
  return value;
}
const HOURS = boundedInt(process.env.LOG_WINDOW_HOURS, 24, 168);
const MAX_GROUPS = boundedInt(process.env.LOG_MAX_GROUPS, 30, 100);

const setOutput = (line) => {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, line + "\n");
};

const { Pool } = pg;
const pool = new Pool({
  connectionString: url,
  ssl: /sslmode=require|[?&]ssl=true/.test(url) ? { rejectUnauthorized: false } : undefined,
});

const git = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

/** The commit whose source a reader has open, and how far each logged release is from it. */
function describeReleases(releases) {
  let checkout = "unknown";
  try { checkout = git("rev-parse", "HEAD").slice(0, 12); } catch { /* not a clone */ }
  const distances = {};
  for (const { release } of releases) {
    if (!/^[0-9a-f]{12}$/.test(release) || checkout === "unknown") continue;
    try {
      const behind = Number(git("rev-list", "--count", `${release}..HEAD`));
      const ahead = Number(git("rev-list", "--count", `HEAD..${release}`));
      distances[release] = behind || ahead
        ? `checkout has ${behind} commits this release lacks${ahead ? `, and lacks ${ahead} of its commits` : ""}` : "same as the checkout";
    } catch { distances[release] = "this commit is not in the clone"; }
  }
  return { checkout, distances };
}

let client;
try {
  client = await pool.connect();
  // One read-only snapshot: both sources describe the same moment, and a mistake cannot write.
  await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  await client.query("SET LOCAL statement_timeout = '60s'");
  const data = await collectReportData(client, { hours: HOURS, maxGroups: MAX_GROUPS });
  await client.query("COMMIT");

  const today = new Date().toISOString().slice(0, 10);
  writeFileSync("bms-log-report.md", formatLogReport(data, { today, hours: HOURS, ...describeReleases(data.releases) }));
  setOutput(`has_errors=${data.serverTotal + data.deviceTotal > 0}`);
  setOutput(`groups=${data.serverTotal + data.deviceTotal}`);
  console.log(`✅ wrote bms-log-report.md (server ${data.serverTotal} groups, device ${data.deviceTotal} groups)`);
} catch (e) {
  // A driver message can quote the connection string or a row; only our own reason is printed.
  console.error("collector failed:", e instanceof SourceUnreadableError ? e.message : e?.code || e?.name || "Error");
  process.exitCode = 1;
} finally {
  client?.release();
  await pool.end();
}
