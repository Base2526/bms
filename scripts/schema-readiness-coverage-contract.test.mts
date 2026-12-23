// =============================================================
// ด่านตรวจ "ลิสต์ readiness ครอบของที่โค้ดต้องมีจริงหรือยัง"
// -------------------------------------------------------------
// `schema-readiness-contract` ตรวจว่าไฟล์ .sql ตรงกับลิสต์ — แต่ตรวจไม่ได้ว่า **ลิสต์เอง
// ครบไหม** ลิสต์ที่ขาดไฟล์คือตัวตรวจที่ตอบว่า "ฐานพร้อม" แล้ว deploy ไปขายไม่ได้สักบิล
// (เกิดจริง: `9.82` เพิ่ม `bms_orders.board_game_session_id` และ `9.87` เพิ่ม
// `restaurant_service_mode` · ทั้งคู่ถูก INSERT ในบิลของทุกช่องทางของทุกร้าน แต่ไม่มีชื่อ
// อยู่ในลิสต์เลย)
//
// ไฟล์นี้เดินกลับทาง: ไล่จาก **คอลัมน์ที่ `createOrderInTx()` เขียนจริง** แล้วบังคับว่า
// ตัวที่มาจาก migration ในช่วงที่ลิสต์ประกาศว่าตัวเองครอบ ต้องถูกประกาศไว้
//
//   cd apps/web && npx tsx --test ../../scripts/schema-readiness-coverage-contract.test.mts
// =============================================================
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import test from "node:test";

import { MIGRATIONS, READINESS_EXEMPTIONS } from "./schemaReadiness.mts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MIGRATION_DIR = path.join(ROOT, "db", "migrations");
const read = (...parts: string[]) => readFileSync(path.join(ROOT, ...parts), "utf8");

/** `9.7` ต้องมาก่อน `9.40` — เรียงด้วยตัวเลข ไม่ใช่ตัวอักษร (กับดักเดิมของรีโปนี้) */
function version(file: string): [number, number] {
  const match = /^(\d+)\.(\d+)__/.exec(file);
  if (!match) throw new Error(`migration name ไม่ตรงรูปแบบ: ${file}`);
  return [Number(match[1]), Number(match[2])];
}
const isAtLeast = (a: [number, number], b: [number, number]) =>
  a[0] !== b[0] ? a[0] > b[0] : a[1] >= b[1];

const migrationFiles = readdirSync(MIGRATION_DIR).filter((file) => /^\d+\.\d+__/.test(file));

test("ทุกไฟล์ที่ลิสต์อ้างถึงต้องมีอยู่จริง", () => {
  for (const migration of MIGRATIONS) {
    assert.ok(
      migrationFiles.includes(migration.file),
      `${migration.file} อยู่ในลิสต์แต่ไม่มีไฟล์ใน db/migrations`
    );
  }
});

test("ของที่ลิสต์บอกให้ตรวจ ต้องถูกสร้างโดยไฟล์นั้นจริง ไม่ใช่ชื่อที่พิมพ์ลอย ๆ", () => {
  for (const migration of MIGRATIONS) {
    const sql = readFileSync(path.join(MIGRATION_DIR, migration.file), "utf8");
    for (const need of migration.needs) {
      if (need.kind === "table") {
        assert.match(
          sql,
          new RegExp(`CREATE TABLE(?:\\s+IF NOT EXISTS)?\\s+(?:public\\.)?${need.name}\\b`, "i"),
          `${migration.file} ไม่ได้สร้างตาราง ${need.name}`
        );
      } else if(need.kind==='constraint') {
        const blocks=sql.match(new RegExp(`ALTER TABLE\\s+(?:public\\.)?${need.table}\\b[\\s\\S]*?;`,'gi'))??[];
        assert.ok(blocks.some(block=>new RegExp(`ADD CONSTRAINT\\s+${need.name}\\b`,'i').test(block)&&block.includes(need.contains)),`${migration.file} must establish the required constraint definition`);
      } else if (need.kind === "policy") {
        // ชื่อ policy อาจประกอบจากชื่อตารางใน DO block — ต้องเห็นทั้งตารางและรูปแบบชื่อในไฟล์นี้
        const code = stripSqlComments(sql);
        assert.match(code, /CREATE POLICY/i, `${migration.file} ไม่ได้สร้าง policy`);
        assert.ok(new RegExp(`CREATE POLICY\\s+${need.name}\\s+ON\\s+${need.table}\\b`, "i").test(code)
          || (code.includes(`'${need.table}'`) && code.includes("'_tenant_isolation'")
            && need.name === `${need.table}_tenant_isolation`),
        `${migration.file} ไม่ได้สร้าง policy ${need.name}`);
      } else if (need.kind === "function") {
        const signature = need.args.replace(/\s+/g, "").toLowerCase();
        const grants = [...stripSqlComments(sql).matchAll(/GRANT EXECUTE ON FUNCTION\s+(?:public\.)?(\w+)\s*\(([^)]*)\)\s+TO\s+bms_app/gi)]
          .map((grant) => `${grant[1]}(${grant[2].replace(/\s+/g, "").toLowerCase()})`);
        assert.ok(grants.includes(`${need.name}(${signature})`), `${migration.file} ไม่ได้ให้ bms_app เรียก ${need.name}(${need.args})`);
      } else {
        // ผูกคอลัมน์กับตารางของมันเสมอ — ไฟล์เดียวแก้ได้หลายตาราง ถ้าเจอคำว่า ADD COLUMN
        // ลอย ๆ ที่ไหนก็ได้ในไฟล์ ด่านนี้จะยืนยันได้แค่ "มีคำนี้อยู่" ไม่ใช่ "เพิ่มให้ตารางนี้"
        const alterBlocks = sql.match(new RegExp(
          `ALTER TABLE(?:\\s+IF EXISTS)?\\s+(?:public\\.)?${need.table}\\b[\\s\\S]*?;`,
          "gi",
        )) ?? [];
        const addsColumn = alterBlocks.some((block) =>
          new RegExp(`ADD COLUMN(?:\\s+IF NOT EXISTS)?\\s+${need.name}\\b`, "i").test(block));
        const createsTable = new RegExp(
          `CREATE TABLE(?:\\s+IF NOT EXISTS)?\\s+(?:public\\.)?${need.table}\\b[\\s\\S]*?\\b${need.name}\\b`,
          "i"
        );
        assert.ok(
          addsColumn || createsTable.test(sql),
          `${migration.file} ไม่ได้เพิ่มคอลัมน์ ${need.table}.${need.name}`
        );
      }
    }
  }
});

test("คอลัมน์ที่ createOrderInTx เขียนทุกบิล ต้องอยู่ในลิสต์ถ้ามาจาก migration ในช่วงที่ลิสต์ครอบ", () => {
  // ลิสต์ประกาศตัวเองว่า "ครอบเฉพาะไฟล์ที่โค้ดปัจจุบันอ้างถึงแบบไม่มีเงื่อนไข" และของเก่ากว่านั้น
  // ถ้าขาดจะพังตั้งแต่หน้าแรกจนเห็นเอง · เส้นแบ่งจึงเป็น "ไฟล์เก่าสุดที่ลิสต์ครอบอยู่" ซึ่งอ่านจาก
  // ลิสต์เอง ไม่ใช่เลขที่ฝังไว้ — เพิ่มของเก่ากว่านี้เข้าลิสต์เมื่อไร ด่านนี้ก็ขยับตามเอง
  const baseline = MIGRATIONS.map((migration) => version(migration.file))
    .reduce((lowest, current) => (isAtLeast(current, lowest) ? lowest : current));

  const orders = read("apps", "web", "lib", "bms", "orders.ts");
  const insert = /INSERT INTO bms_orders \(([\s\S]*?)\)\s*\r?\n?\s*VALUES/.exec(orders);
  assert.ok(insert, "หา INSERT INTO bms_orders ใน orders.ts ไม่เจอ — ด่านนี้ต้องเล็งใหม่ ไม่ใช่ลบทิ้ง");
  const inserted = insert![1].split(",").map((column) => column.trim()).filter(Boolean);
  assert.ok(inserted.length > 15, `อ่านคอลัมน์ได้แค่ ${inserted.length} ตัว — regex น่าจะตัดผิด`);

  // คอลัมน์ไหนมาจากไฟล์ไหน (ตัวแรกที่เพิ่มชนะ)
  const addedBy = new Map<string, string>();
  for (const file of [...migrationFiles].sort((a, b) => {
    const [am, an] = version(a); const [bm, bn] = version(b);
    return am - bm || an - bn;
  })) {
    const sql = readFileSync(path.join(MIGRATION_DIR, file), "utf8");
    const alters = /ALTER TABLE\s+(?:IF EXISTS\s+)?(?:public\.)?bms_orders\b([\s\S]*?);/gi;
    let alter: RegExpExecArray | null;
    while ((alter = alters.exec(sql))) {
      const columns = /ADD COLUMN\s+(?:IF NOT EXISTS\s+)?([a-z_][a-z0-9_]*)/gi;
      let column: RegExpExecArray | null;
      while ((column = columns.exec(alter[1]))) {
        if (!addedBy.has(column[1])) addedBy.set(column[1], file);
      }
    }
  }

  const declared = new Set(
    MIGRATIONS.flatMap((migration) => migration.needs)
      .filter((need): need is { kind: "column"; table: string; name: string } =>
        need.kind === "column" && need.table === "bms_orders")
      .map((need) => need.name)
  );

  const missing = inserted
    .filter((column) => addedBy.has(column))
    .filter((column) => isAtLeast(version(addedBy.get(column)!), baseline))
    .filter((column) => !declared.has(column));

  assert.deepEqual(
    missing,
    [],
    `คอลัมน์นี้ถูก INSERT ทุกบิลแต่ไม่มีใน schemaReadiness — ฐานที่ยังไม่ apply จะ "ผ่าน readiness" `
    + `แล้วขายไม่ได้ทั้งระบบ: ${missing.map((column) => `${column} (${addedBy.get(column)})`).join(", ")}`
  );
});

// -------------------------------------------------------------
// ด่านข้างบนเดินจาก INSERT INTO bms_orders ตัวเดียว จึงมองไม่เห็นคอลัมน์ที่ตารางอื่นเขียนทุกบิล
// (2026-12-22: `10.119` เพิ่ม bms_inventory_value_entries.fish_intake_line_id ซึ่ง valuation INSERT
// ทุก movement แต่ไม่มีในลิสต์ — ฐานที่ขาดไฟล์นี้ได้คำตอบว่า "ครบ" แล้วขายไม่ได้ทั้งระบบ)
// -------------------------------------------------------------

/** ตัดคอมเมนต์ก่อนอ่านเสมอ — บล็อก ROLLBACK ท้าย migration มีชื่อตาราง/คอลัมน์อยู่เต็ม */
const stripSqlComments = (sql: string) => sql.replace(/--.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");

type SchemaChange = { tables: string[]; columns: Array<{ table: string; name: string }>; behavior: string[] };
const schemaChanges = new Map<string, SchemaChange>(migrationFiles.map((file) => {
  const sql = stripSqlComments(readFileSync(path.join(MIGRATION_DIR, file), "utf8"));
  return [file, {
    tables: [...sql.matchAll(/CREATE TABLE\s+(?:IF NOT EXISTS\s+)?(?:public\.)?(bms_\w+)/gi)]
      .map((match) => match[1]),
    columns: [...sql.matchAll(/ALTER TABLE\s+(?:IF EXISTS\s+)?(?:ONLY\s+)?(?:public\.)?(\w+)([^;]*);/gi)]
      .flatMap((alter) => [...alter[2].matchAll(/ADD COLUMN\s+(?:IF NOT EXISTS\s+)?(\w+)/gi)]
        .map((column) => ({ table: alter[1], name: column[1] }))),
    behavior: [...sql.matchAll(/CREATE\s+(?:OR REPLACE\s+)?(POLICY|FUNCTION|TRIGGER)\s+(?:public\.)?(%?\w+)/gi)]
      .map((match) => `${match[1].toUpperCase()} ${match[2]}`),
  }] as const;
}));

const declaredFiles = new Set(MIGRATIONS.map((migration) => migration.file));
/** ไม่มีบันทึกว่า production มีไฟล์ใดหลัง 9.93 — ตั้งแต่จุดนี้จึงห้ามเดาว่า "น่าจะรันแล้ว" */
const FIRST_UNRECORDED: [number, number] = [9, 94];

test("migration ที่สร้างตาราง คอลัมน์ policy หรือฟังก์ชัน ต้องถูกตรวจ หรือถูกยกเว้นพร้อมเหตุผล", () => {
  const undecided = migrationFiles
    .filter((file) => isAtLeast(version(file), FIRST_UNRECORDED))
    .filter((file) => {
      const change = schemaChanges.get(file)!;
      return change.tables.length > 0 || change.columns.length > 0 || change.behavior.length > 0;
    })
    .filter((file) => !declaredFiles.has(file) && !Object.hasOwn(READINESS_EXEMPTIONS, file));
  assert.deepEqual(undecided, [],
    "เพิ่มเข้า MIGRATIONS แล้ว regenerate db/checks/schema-readiness.sql หรือใส่ READINESS_EXEMPTIONS พร้อมเหตุผล");
});

test("รายการยกเว้นต้องมีไฟล์จริง มีเหตุผล และไม่ซ้ำกับลิสต์ที่ตรวจ", () => {
  for (const [file, reason] of Object.entries(READINESS_EXEMPTIONS)) {
    assert.ok(migrationFiles.includes(file), `${file} อยู่ในรายการยกเว้นแต่ไม่มีไฟล์จริง`);
    assert.ok(reason.trim().length > 30, `${file} ต้องบอกว่าทำไมขาดได้`);
    assert.ok(!declaredFiles.has(file), `${file} อยู่ทั้งในลิสต์ที่ตรวจและรายการยกเว้น`);
  }
});

test("ไฟล์ที่ประกาศแล้ว ต้องประกาศคอลัมน์ที่เพิ่มให้ตารางเดิมครบทุกตัว", () => {
  const declared = new Set(MIGRATIONS.flatMap((migration) => migration.needs)
    .filter((need) => need.kind === "column")
    .map((need) => `${need.kind === "column" ? need.table : ""}.${need.name}`));
  const missing = [...schemaChanges]
    .filter(([file]) => declaredFiles.has(file) && isAtLeast(version(file), [10, 112]))
    .flatMap(([file, change]) => change.columns
      .filter((column) => !change.tables.includes(column.table))
      .filter((column) => !declared.has(`${column.table}.${column.name}`))
      .map((column) => `${column.table}.${column.name} (${file})`));
  assert.deepEqual(missing, []);
});

test("คอลัมน์ที่ INSERT ของเส้นทางเงิน สต็อก audit และ login เขียน ต้องอยู่ในลิสต์", () => {
  // เดินจากซอร์สจริง: คอลัมน์ไหนมาจาก migration ไหน แล้วไฟล์นั้นถูกตรวจหรือยัง
  // ยกเว้นไม่ได้ — INSERT ที่ระบุชื่อคอลัมน์ล้มทันทีถ้าไม่มีคอลัมน์ ไม่มีทาง fallback
  const hotPaths: Array<[file: string, table: string]> = [
    ["inventoryValuation.ts", "bms_inventory_value_entries"],
    ["audit.ts", "bms_audit_log"],
    ["securityEvents.ts", "bms_security_events"],
    ["pos.ts", "bms_pos_returns"],
    ["pos.ts", "bms_pos_blind_returns"],
    ["orders.ts", "bms_order_items"],
    ["movements.ts", "bms_stock_movements"],
    ["taxDocuments.ts", "bms_tax_documents"],
    ["restockSubscriptions.ts", "bms_restock_subscriptions"],
    ["retentionCampaigns.ts", "bms_retention_campaigns"],
    ["storeProfile.ts", "bms_store_profile"],
    ["operationProduction.ts", "bms_operation_production"],
  ];
  const addedBy = new Map<string, string>();
  for (const file of [...migrationFiles].sort((a, b) => {
    const [am, an] = version(a); const [bm, bn] = version(b);
    return am - bm || an - bn;
  })) {
    for (const column of schemaChanges.get(file)!.columns) {
      const key = `${column.table}.${column.name}`;
      if (!addedBy.has(key)) addedBy.set(key, file);
    }
  }
  const covered = new Set(MIGRATIONS.flatMap((migration) => migration.needs)
    .map((need) => need.kind === "column" ? `${need.table}.${need.name}` : need.name));
  const missing: string[] = [];
  for (const [file, table] of hotPaths) {
    const source = read("apps", "web", "lib", "bms", file);
    const inserts = [...source.matchAll(new RegExp(`INSERT INTO\\s+${table}\\s*\\(([^)]*)\\)`, "g"))];
    assert.ok(inserts.length > 0, `หา INSERT INTO ${table} ใน ${file} ไม่เจอ — ต้องเล็งใหม่ ไม่ใช่ลบทิ้ง`);
    const columns = inserts.flatMap((insert) => insert[1].split(",").map((column) => column.trim()));
    if (!covered.has(table)) {
      const creator = [...schemaChanges].find(([, change]) => change.tables.includes(table))?.[0];
      if (creator && isAtLeast(version(creator), FIRST_UNRECORDED)) missing.push(`${table} (${creator})`);
    }
    for (const column of columns) {
      const key = `${table}.${column}`;
      const creator = addedBy.get(key);
      if (!creator || !isAtLeast(version(creator), FIRST_UNRECORDED)) continue;
      if (!covered.has(key)) missing.push(`${key} (${creator}, เขียนใน ${file})`);
    }
  }
  assert.deepEqual([...new Set(missing)], []);
});

test("ฟังก์ชันที่แอปเรียกตรง ต้องถูกตรวจด้วยไฟล์ล่าสุดที่ให้สิทธิ์ bms_app หรือไฟล์นั้นถูกยกเว้น", () => {
  // ตารางของไฟล์เดียวกันอาจถูกสร้างไว้ก่อนแล้ว แต่ฟังก์ชันมาทีหลัง — readiness เดิมจึงตอบว่าครบ
  const grantedBy = new Map<string, string>();
  for (const file of migrationFiles) {
    if (!isAtLeast(version(file), FIRST_UNRECORDED)) continue;
    const change = schemaChanges.get(file)!;
    if (change.tables.length || change.columns.length) continue;
    const sql = stripSqlComments(readFileSync(path.join(MIGRATION_DIR, file), "utf8"));
    for (const grant of sql.matchAll(/GRANT EXECUTE ON FUNCTION\s+(?:public\.)?(\w+)/gi)) grantedBy.set(grant[1], file);
  }
  assert.ok(grantedBy.size >= 8, `อ่านฟังก์ชันได้แค่ ${grantedBy.size} ตัว — regex น่าจะพลาด`);
  const checked = new Set(MIGRATIONS.flatMap((migration) => migration.needs)
    .flatMap((need) => need.kind === "function" ? [need.name] : []));
  const missing = [...grantedBy].filter(([name, file]) => !checked.has(name) && !Object.hasOwn(READINESS_EXEMPTIONS, file));
  assert.deepEqual(missing, []);
});
