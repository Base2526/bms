// =============================================================
// ตัวรันชุดเทสกลาง — "รันทุกอย่าง" ต้องเป็นคำสั่งเดียวที่จำได้
// -------------------------------------------------------------
// ก่อนหน้านี้ชุดเทส 42 ไฟล์ถูกรันด้วยคำสั่งยาว ๆ ที่จดไว้ใน CLAUDE.local.md แล้วต้อง
// ก็อปมาต่อชื่อไฟล์เอง ผลคือเทส DB หลายชุดไม่เคยถูกรันจริงในรอบที่แก้โค้ด (โน้ตของ
// 9.5 / 9.6 / 9.29 เขียนตรง ๆ ว่า "ยังไม่ได้รันในรอบนี้") — เทสที่รันยากคือเทสที่ไม่ถูกรัน
//
//   node scripts/run-contract-tests.mjs pure   # ไม่ต้องมี DB
//   node scripts/run-contract-tests.mjs db     # ต้องมี Postgres + env
//   node scripts/run-contract-tests.mjs all
//
// อาร์กิวเมนต์ที่สามคือ "ชื่อไฟล์บางส่วน" สำหรับตอนกำลังแก้ไฟล์ใดไฟล์หนึ่ง:
//   node scripts/run-contract-tests.mjs db restaurant-request
//
// มีไว้เพราะทางเลือกเดิมคือรันมือด้วย `npx tsx --test <ไฟล์>` ซึ่ง **ข้ามด่านตรวจ host
// ด้านล่างทั้งหมด** และ 34 จาก 35 ไฟล์ของชุด DB ไม่มีด่านของตัวเอง — ชุดนี้เขียนจริงลงฐาน
// จึงต้องมีทางรันไฟล์เดียวที่ยังผ่านด่านและได้ shim ครบ ไม่ใช่ให้คนเลี่ยงไปรันมือ
//
// เรียกผ่าน npm จาก apps/web ได้เลย: npm run test:pure / npm run test:db / npm run gate
// =============================================================

import { spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { mergeTap, planBatches } from "./testing/tapBatches.mjs";
import { summarizeTapFailures } from "./testing/tapFailures.mjs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SCRIPTS = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(SCRIPTS, "..");
const WEB = path.join(REPO, "apps", "web");

const mode = (process.argv[2] ?? "pure").toLowerCase();
if (!["pure", "db", "all"].includes(mode)) {
  console.error(`ไม่รู้จักโหมด "${mode}" — ใช้ pure | db | all`);
  process.exit(2);
}
const listOnly = process.argv[3] === "--list";
const filter = listOnly ? "" : (process.argv[3] ?? "").trim();

/**
 * เดิน `scripts/`, `scripts/ai-eval/` และ `scripts/infra/`
 *
 * ชุด ai-eval (deterministic contract ไม่ต่อ provider/DB) เคยอยู่นอกประตูนี้ เพราะตัวเดินไฟล์
 * อ่านเฉพาะชั้นบนสุด — README ของมันบอกให้ "รันมือทีละไฟล์" ซึ่งแปลว่าไม่มีใครรัน (บทเรียนเดียวกับ
 * ตอนตั้ง gate ครั้งแรกที่พบว่าชุด pure แดงอยู่ 2 ตัวโดยไม่มีใครรู้) · ยืนยันแล้วว่าทั้งชุดเขียว
 * และใช้เวลา ~6 วิ จึงอยู่ในโหมด pure ได้
 * `run.mjs` (live-model eval) ไม่ใช่ `.test.mts` จึงไม่ถูกหยิบมา
 */
const collect = (dir, prefix = "") =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? ["ai-eval", "infra"].includes(entry.name)
        ? collect(path.join(dir, entry.name), `${entry.name}/`)
        : []
      : entry.name.endsWith(".test.mts") || (prefix === "" && entry.name === "retail-local-migration-checksum.test.mjs")
        ? [`${prefix}${entry.name}`]
        : []
  );
const all = collect(SCRIPTS).sort();
/** ชื่อไฟล์คือสัญญา: `-db-contract` = ต้องมี Postgres จริง ที่เหลือรันที่ไหนก็ได้ */
const isDb = (f) => f.includes("-db-contract");
const inMode = all.filter((f) => (mode === "all" ? true : mode === "db" ? isDb(f) : !isDb(f)));
if (inMode.length === 0) {
  console.error("ไม่พบไฟล์เทสสำหรับโหมดนี้ — การเดินไดเรกทอรีคงพลาด");
  process.exit(2);
}

// ตัวกรองที่ไม่ตรงอะไรเลยต้องดัง ไม่ใช่ "ผ่าน 0 ไฟล์" ซึ่งอ่านเหมือนเทสเขียว
const files = filter ? inMode.filter((f) => f.includes(filter)) : inMode;
if (listOnly) {
  console.log(JSON.stringify(files.map(f => `scripts/${f}`)));
  process.exit(0);
}
if (files.length === 0) {
  console.error(`ตัวกรอง "${filter}" ไม่ตรงไฟล์ไหนในโหมด ${mode} (${inMode.length} ไฟล์)`);
  console.error("ตัวอย่างชื่อที่มี: " + inMode.slice(0, 4).map((f) => f.replace(".test.mts", "")).join(", "));
  process.exit(2);
}

/**
 * เทส DB เขียนจริงลงฐาน และบางชุดแก้ค่าของร้านจริงแล้วคืนตอน teardown (เช่น
 * product-vat-category ที่แก้ประเภทภาษีของสินค้าทั้งร้าน) — รันผิดฐานคือแก้ข้อมูลลูกค้า
 * จึงกันไว้ที่นี่ ไม่ใช่พึ่งความระมัดระวังของคนพิมพ์คำสั่ง
 */
if (mode !== "pure") {
  const host = (process.env.POSTGRES_HOST ?? "").trim();
  const db = (process.env.POSTGRES_DB ?? "").trim();
  if (!host || !db) {
    console.error(
      "เทส DB ต้องมี POSTGRES_HOST + POSTGRES_DB (และ POSTGRES_USER/POSTGRES_PASSWORD)\n" +
        "ดูคำสั่งเต็มใน CLAUDE.local.md § ก่อน production"
    );
    process.exit(2);
  }
  const LOCAL = ["localhost", "127.0.0.1", "::1", "postgres", "db"];
  if (!LOCAL.includes(host) && process.env.BMS_TEST_ALLOW_REMOTE_DB !== "1") {
    console.error(
      `ปฏิเสธการรันเทส DB กับ host "${host}" ซึ่งไม่ใช่เครื่องท้องถิ่น\n` +
        "ชุดนี้เขียนจริงลงฐาน ห้ามรันกับ production\n" +
        "ถ้าเป็น staging ที่ตั้งใจจริง ตั้ง BMS_TEST_ALLOW_REMOTE_DB=1"
    );
    process.exit(2);
  }
  console.log(`[gate] เทส DB จะรันกับ ${host}/${db}`);
}

/**
 * ผลลัพธ์ออกสองทาง: จอ + ไฟล์ — ทางเดียวไม่พอทั้งคู่
 *
 * จอเดิมพิมพ์ TAP ทั้งก้อน = **5,445 บรรทัด / 249 KB** ต่อรอบที่ผ่าน ซึ่ง 66% เป็นบล็อก YAML
 * ของเทสที่ผ่าน · ตอนแดงต้อง `grep "^not ok"` เอง และ scrollback อาจไม่พอ
 * ส่วนถ้าเขียนลงไฟล์แล้วจอเงียบ รอบที่ใช้ 30 วินาที (โหมด DB นานกว่า) จะแยกไม่ออกว่า
 * ค้างหรือกำลังทำงาน
 *
 * จอ = spec (มี `ℹ tests/pass/fail` + section `✖ failing tests:` ที่ลิสต์เฉพาะตัวแดง)
 * ไฟล์ = TAP เต็ม ไม่มี ANSI จึง grep/diff ได้ — งานที่ต้องใช้ไฟล์จริงมีสามอย่างและทำอยู่แล้ว
 * ด้วยมือ: ไล่ตัวแดง · diff ชื่อเทสที่แดงก่อน/หลังเพื่อยืนยันว่าไม่มี regression · mutation test
 *
 * ไม่ใช้ `tee` เพราะ exit code จะต้องพึ่ง PIPESTATUS แล้วหลุดง่ายบน shell ผสมของ Windows
 * — reporter destination ของ node ไม่มีปัญหานั้น (ยืนยันแล้วว่า exit code ยังถูกทั้ง 0 และ 1)
 */
const OUT_DIR = path.resolve(process.env.BMS_TEST_OUTPUT_DIR || path.join(REPO, ".test-output"));
mkdirSync(OUT_DIR, { recursive: true });
const tapFile = path.join(OUT_DIR, `${mode}.tap`);
const runFile = path.join(OUT_DIR, `${mode}.run.txt`);

/**
 * `.run.txt` เขียนโดยตัวรันเอง ไม่ใช่ node — มีสองหน้าที่ที่ไฟล์ TAP ทำแทนไม่ได้:
 *
 *   1. **บอกว่ารันกับฐานไหน** (โหมด DB) · ไฟล์ผลที่ไม่รู้ว่าเป็นของฐานไหนตอบอะไรไม่ได้
 *   2. **แยก "รันจบ" ออกจาก "ตายกลางทาง"** · process ที่ถูกฆ่าทิ้งไฟล์ครึ่งเดียวที่ไม่มี
 *      `not ok` แล้วอ่านเหมือนผ่าน — บรรทัด `exit=` ถูกเขียน *หลัง* ลูกจบเท่านั้น
 *      **ไม่มีบรรทัด `exit=` = รอบนั้นยังไม่จบ ห้ามอ่านว่าเขียว**
 */
const startedAt = new Date();
const commit = spawnSync("git", ["rev-parse", "--short", "HEAD"], { cwd: REPO, encoding: "utf8" });
writeFileSync(runFile, [
  `mode=${mode}`,
  `filter=${filter || "-"}`,
  `files=${files.length}`,
  `commit=${(commit.stdout ?? "").trim() || "unknown"}`,
  `database=${mode === "pure" ? "-" : `${process.env.POSTGRES_HOST}/${process.env.POSTGRES_DB}`}`,
  `started=${startedAt.toISOString()}`,
  `tap=${path.relative(REPO, tapFile)}`,
  "files:",
  ...files.map((f) => `  ${f}`),
  "",
].join("\n"));

const argsFor = (batch, tap) => [
  "tsx",
  // ต้องเป็น file:// URL — บน Windows path แบบ C:\... ถูก ESM loader อ่านเป็น protocol "c:"
  // แล้วทุกไฟล์เทสล้มพร้อมกันด้วย ERR_UNSUPPORTED_ESM_URL_SCHEME
  "--import",
  pathToFileURL(path.join(SCRIPTS, "testing", "next-runtime-shim.mjs")).href,
  // ต้องมาคู่กับ --test-force-exit เสมอ: ลูกเรียก process.exit() ทันทีที่เทสจบ และบน macOS
  // stdout ที่เป็น pipe เขียนแบบ async — ผลเทสที่ค้างคิวหายเงียบ ๆ แล้วรายงานว่าผ่าน
  // (เคยเห็น pharmacy-customer-assistance นับได้ 173–211 เทสสลับกันทุกรอบ) ดูหัวไฟล์ preload
  "--import",
  pathToFileURL(path.join(SCRIPTS, "testing", "blocking-stdio.mjs")).href,
  "--test",
  // สองชุดขึ้นไปใช้ร้านแรกร่วมกัน รันขนานกันแล้วเหยียบกันเอง (บทเรียนจาก loyalty/pos)
  "--test-concurrency=1",
  "--test-force-exit",
  "--test-reporter=spec",
  "--test-reporter-destination=stdout",
  "--test-reporter=tap",
  `--test-reporter-destination=${path.relative(WEB, tap)}`,
  // พาธสัมพัทธ์กับ cwd ของลูก ไม่ใช่พาธเต็ม — บน Windows คำสั่งถูกส่งผ่าน cmd.exe ซึ่งมี
  // เพดานความยาว 8,191 ตัวอักษร · พาธเต็ม 80 กว่าไฟล์เคยทะลุเพดานแล้วได้แค่
  // "The syntax of the command is incorrect." ซึ่งไม่บอกอะไรเลยว่าเกิดอะไรขึ้น
  ...batch.map((f) => path.relative(WEB, path.join(SCRIPTS, f))),
];

// เรียก CLI ของ dependency ผ่าน Node โดยตรง ไม่ผ่าน cmd.exe: รายชื่อ pure suites เกิน
// เพดาน command line 8,191 ตัวของ cmd แล้ว แม้ตัว CreateProcess เองรับได้ราว 32K.
// เกินนั้นแบ่งเป็นหลายคำสั่งแล้วรวม exit/TAP (2026-12-30: รายชื่อ pure ยาว 30,010 ตัว); อย่ากลับไป
// shell:true เพราะจะทำให้ gate Windows หยุดก่อนรันเทสทันที.
const tsxCli = path.join(WEB, "node_modules", "tsx", "dist", "cli.mjs");
const lengthOf = (values) => values.reduce((sum, arg) => sum + arg.length + 3, 4);
const commandLimit = Number(process.env.BMS_TEST_COMMAND_LIMIT) || (process.platform === "win32" ? 28_000 : Infinity);
const partFile = (index) => `${tapFile}.part-${index + 1}`;
const batches = planBatches(files, (f) => path.relative(WEB, path.join(SCRIPTS, f)).length + 3,
  commandLimit - lengthOf([process.execPath, tsxCli, ...argsFor([], partFile(98)).slice(1)]));

console.log(
  `[gate] โหมด ${mode} — ${files.length} ไฟล์` +
    (filter ? ` (กรองด้วย "${filter}" จาก ${inMode.length})` : "")
);
let exitCode = 0;
for (const [index, batch] of batches.entries()) {
  if (batches.length > 1) console.log(`[gate] ชุดย่อย ${index + 1}/${batches.length} — ${batch.length} ไฟล์`);
  const args = argsFor(batch, batches.length > 1 ? partFile(index) : tapFile);
  // A part left by a killed run must not stand in for this one.
  if (batches.length > 1) rmSync(partFile(index), { force: true });
  const run = spawnSync(process.execPath, [tsxCli, ...args.slice(1)], {
    cwd: WEB,
    stdio: "inherit",
    shell: false,
  });
  // A red batch does not stop the others: one run must name every failure.
  exitCode ||= run.status ?? 1;
}
if (batches.length > 1) {
  const parts = batches.map((_, index) => {
    try { return readFileSync(partFile(index), "utf8"); } catch { return ""; }
  });
  const merged = mergeTap(parts);
  writeFileSync(tapFile, merged);
  batches.forEach((_, index) => rmSync(partFile(index), { force: true }));
  console.log(`[gate] รวม ${batches.length} ชุดย่อย: ${[...merged.matchAll(/^# (tests|pass|fail|skipped) (\d+)$/gm)].map((m) => `${m[1]} ${m[2]}`).join(" · ")}`);
}
const finishedAt = new Date();
appendFileSync(runFile, [
  `finished=${finishedAt.toISOString()}`,
  `duration_ms=${Date.now() - startedAt.getTime()}`,
  `exit=${exitCode}`,
  "",
].join("\n"));

/**
 * ไฟล์ที่สามคือ "อันที่เอาไปแปะได้" — TAP เต็มก็อปส่งใครไม่ไหว (263 KB ตอนเขียว และ
 * **หนึ่ง** assertion ที่แดงกินได้ 28 KB เพราะ assert.match ที่ล้มพิมพ์ทั้งไฟล์ต้นฉบับออกมา)
 *
 * **เขียนทุกรอบ ไม่ใช่เฉพาะตอนแดง** — ไฟล์เก่าที่ค้างจากรอบก่อนคือสิ่งที่จะถูกก็อปส่งต่อ
 * โดยไม่มีใครรู้ว่ามันเป็นของรอบไหน · รอบที่เขียวจึงต้องถูกเขียนทับด้วยคำว่า "ไม่มีเทสที่แดง"
 */
const failureFile = path.join(OUT_DIR, `${mode}.failures.txt`);
// พาธในหัวไฟล์ต้องอ่านรู้เรื่อง — ถ้า BMS_TEST_OUTPUT_DIR ชี้ออกนอกรีโป path.relative
// จะได้ "../../.." ยาวเหยียดซึ่งไม่ช่วยใคร ใช้พาธเต็มแทน
const posix = (value) => value.split(path.sep).join("/");
const rel = (target) => {
  const value = posix(path.relative(REPO, target));
  return value.startsWith("..") ? posix(target) : value;
};
try {
  writeFileSync(failureFile, summarizeTapFailures(readFileSync(tapFile, "utf8"), {
    mode,
    filter: filter || "-",
    files: files.length,
    commit: (commit.stdout ?? "").trim() || "unknown",
    database: mode === "pure" ? "-" : `${process.env.POSTGRES_HOST}/${process.env.POSTGRES_DB}`,
    started: startedAt.toISOString(),
    finished: finishedAt.toISOString(),
    duration_ms: Date.now() - startedAt.getTime(),
    exit: exitCode,
    tap: rel(tapFile),
  }));
} catch (error) {
  // อ่าน TAP ไม่ได้ = ลูกตายก่อนเขียนผลลงไฟล์ · ต้องบอกตรง ๆ ไม่ใช่ทิ้งไฟล์ของรอบก่อนไว้
  // ให้คนก็อปส่งต่อโดยเข้าใจว่าเป็นผลของรอบนี้
  writeFileSync(failureFile, [
    "# BMS contract tests — สรุปเฉพาะที่แดง",
    `mode=${mode}`,
    `exit=${exitCode}`,
    "",
    `⚠️ อ่านไฟล์ TAP ไม่ได้: ${error instanceof Error ? error.message : String(error)}`,
    "   แปลว่ารอบนี้ตายก่อนตัวรันเทสจะเขียนผลลงไฟล์ — ดูข้อความบนจอแทน",
    "",
  ].join("\n"));
}

console.log(
  `[gate] ผลเต็ม ${rel(tapFile)}` +
    ` · สรุปรอบนี้ ${rel(runFile)}` +
    ` · ${exitCode === 0 ? "ไม่มีตัวแดง" : "ตัวที่แดง — ก็อปไฟล์นี้ส่งต่อได้"} ` +
    rel(failureFile)
);
process.exit(exitCode);
