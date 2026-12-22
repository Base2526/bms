import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { query } from "../apps/web/lib/db.ts";

const XLSX = createRequire(new URL("../apps/web/package.json", import.meta.url))("xlsx");

test("real DB, storage and report engine preserve one branch's monthly sales and purchase VAT files", async () => {
  assert.equal(process.env.POSTGRES_HOST, "127.0.0.1");
  assert.equal(process.env.POSTGRES_PORT, "5433");
  assert.equal(process.env.POSTGRES_DB, "bms_realtime_test");
  assert.equal((await query("SELECT current_database() AS name")).rows[0].name, "bms_realtime_test");
  const originalStorageDir = process.env.STORAGE_DIR;
  const storageDir = mkdtempSync(join(tmpdir(), "bms-tax-db-contract-"));
  process.env.STORAGE_DIR = storageDir;
  const tenant = randomUUID();
  const otherTenant = randomUUID();
  const files: Array<{ id: number; relpath: string }> = [];
  let created = false;
  try {
    const { generateReport, getTaxPrintReport, findGeneratedReportByFileId } = await import("../apps/web/lib/bms/reportEngine.ts");
    const { readStoredFile, deleteStoredFile } = await import("../apps/web/lib/storage.ts");
    await query("INSERT INTO bms_tenants(id,name,slug) VALUES($1,'FAKE VAT file contract',$2),($3,'FAKE other VAT tenant',$4)",
      [tenant, `fake-vat-file-${tenant}`, otherTenant, `fake-vat-other-${otherTenant}`]);
    created = true;
    await query(`INSERT INTO bms_store_profile(tenant_id,vat_registered,price_includes_vat,vat_rate,tax_id,calendar_era,address)
      VALUES($1,TRUE,TRUE,7,'0105555555554','BE','FAKE seller address')`, [tenant]);
    const branches: string[] = [];
    for (const [code, branchCode] of [["HQ", "00000"], ["BR", "00001"]]) {
      branches.push((await query<{ id: string }>(`INSERT INTO bms_locations(tenant_id,code,name,branch_code,is_head_office,active,address)
        VALUES($1,$2,$2,$3,$4,TRUE,'FAKE address') RETURNING id`, [tenant, code, branchCode, code === "HQ"])).rows[0].id);
    }
    const actor = (await query<{ id: string }>(`INSERT INTO users(name,username,email,role,role_id,tenant_id,password_hash,fake_test)
      SELECT 'FAKE VAT actor',$2,$2,'Administrator',id,$1,'x',TRUE FROM roles WHERE name='Administrator'
      ORDER BY id LIMIT 1 RETURNING id`, [tenant, `fake-vat-file-${tenant}@example.invalid`])).rows[0].id;
    await query("INSERT INTO bms_user_allowed_locations(tenant_id,user_id,location_id) VALUES($1,$2,$3)",
      [tenant, actor, branches[0]]);
    const orders: string[] = [];
    for (const branch of branches) orders.push((await query<{ id: string }>(`INSERT INTO bms_orders
      (tenant_id,channel,customer_ref,status,total_amount,location_id,paid_at)
      VALUES($1,'pos','fake-vat-file','COMPLETED',107,$2,now()) RETURNING id`, [tenant, branch])).rows[0].id);
    let originalDoc: string | null = null;
    for (const [branch, order, type, no, gross, vat, day] of [
      [branches[0], orders[0], "FULL", "FAKE-FULL-HQ", 107, 7, "2026-11-10"],
      [branches[0], orders[0], "CREDIT_NOTE", "FAKE-CREDIT-HQ", 53.5, 3.5, "2026-11-15"],
      [branches[0], orders[0], "DEBIT_NOTE", "FAKE-DEBIT-HQ", 21.4, 1.4, "2026-11-20"],
      [branches[1], orders[1], "FULL", "FAKE-FULL-BR", 107, 7, "2026-11-10"],
    ] as const) {
      const row = await query<{ id: string }>(`INSERT INTO bms_tax_documents
        (tenant_id,location_id,order_id,doc_type,doc_no,issued_at,issue_date,taxable_amount,vat_amount,grand_total,
         buyer_name,buyer_tax_id,buyer_branch_code,seller_name,seller_tax_id,seller_branch_code,seller_address,references_document_id)
        VALUES($1,$2,$3,$4,$5,($9::date::timestamp AT TIME ZONE 'Asia/Bangkok'),$9,$6,$7,$8,
          'FAKE Buyer','0105555555554','00000','FAKE VAT file contract','0105555555554','00000','FAKE address',$10)
        RETURNING id`, [tenant, branch, order, type, no, gross, vat, gross, day, type === "FULL" ? null : originalDoc]);
      if (type === "FULL" && branch === branches[0]) originalDoc = row.rows[0].id;
    }
    for (const [branch, kind, no, base, vat, ref, reason] of [
      [branches[0], "TAX_INVOICE", "FAKE-INPUT-HQ", 200, 14, null, null],
      [branches[0], "SUPPLIER_CREDIT_NOTE", "FAKE-SC-HQ", 50, 3.5, "FAKE-INPUT-HQ", "FAKE credit"],
      [branches[0], "SUPPLIER_DEBIT_NOTE", "FAKE-SD-HQ", 20, 1.4, "FAKE-INPUT-HQ", "FAKE debit"],
      [branches[1], "TAX_INVOICE", "FAKE-INPUT-BR", 100, 7, null, null],
    ] as const) await query(`INSERT INTO bms_expense_documents
      (tenant_id,location_id,category,document_kind,payee_name,payee_tax_id,payee_branch_code,document_no,
       document_date,received_date,amount_before_vat,vat_amount,vat_claim_month,status,reference_document_no,adjustment_reason)
      VALUES($1,$2,'OTHER',$3,'FAKE Supplier','0105555555554','00000',$4,'2026-10-25',
        CASE WHEN $3='TAX_INVOICE' THEN NULL ELSE '2026-11-05'::date END,$5,$6,'2026-11-01','ACTIVE',$7,$8)`,
    [tenant, branch, kind, no, base, vat, ref, reason]);

    const ctx = { scope: "admin", admin: { id: actor, tenant_id: tenant, role: "Administrator", email: `fake-vat-file-${tenant}@example.invalid` } };
    for (const [reportType, format, expectedBase, expectedVat, names] of [
      ["VAT_SALES", "XLSX", 70, 4.9, ["FAKE-FULL-HQ", "FAKE-CREDIT-HQ", "FAKE-DEBIT-HQ"]],
      ["VAT_PURCHASE", "CSV", 170, 11.9, ["FAKE-INPUT-HQ", "FAKE-SC-HQ", "FAKE-SD-HQ"]],
    ] as const) {
      const screen = await getTaxPrintReport(tenant, ctx, { reportType, from: "2026-11-01", to: "2026-11-30" });
      const result = await generateReport(tenant, ctx, { reportType, format, dateFrom: "2026-11-15", dateTo: "2026-11-20" });
      assert.equal(result.fileUrl, `/api/bms/reports/download/${result.fileId}`);
      const file = (await query<{ id: number; relpath: string; tenant_id: string; visibility: string; mimetype: string }>(
        "SELECT id,relpath,tenant_id,visibility,mimetype FROM files WHERE id=$1", [result.fileId])).rows[0];
      files.push(file);
      assert.equal(file.tenant_id, tenant);
      assert.equal(file.visibility, "private");
      const params = (await query<{ params: any }>("SELECT params FROM bms_generated_reports WHERE tenant_id=$1 AND file_id=$2",
        [tenant, result.fileId])).rows[0].params;
      assert.deepEqual([params.dateFrom, params.dateTo, params.locationIds], ["2026-11-01", "2026-11-30", [branches[0]]]);
      const bytes = await readStoredFile(file.relpath);
      assert.ok(bytes.length > 100);
      const fileText = format === "CSV" ? bytes.toString("utf8") :
        XLSX.utils.sheet_to_json(XLSX.read(bytes, { type: "buffer" }).Sheets[`ภาษีขาย-00000-1`],
          { header: 1, defval: "" }).map((row: any) => row.join(",")).join("\n");
      const screenText = screen.sheets.flatMap((sheet: any) => sheet.rows.map((row: any) => Object.values(row).join(","))).join("\n");
      for (const name of names) { assert.match(fileText, new RegExp(name)); assert.match(screenText, new RegExp(name)); }
      assert.doesNotMatch(fileText, /FAKE-(FULL|INPUT)-BR/);
      assert.match(fileText, /70,4\.9|70\.00,4\.90|170,11\.9|170\.00,11\.90/);
      assert.ok(screen.sheets.some((sheet: any) => sheet.footer?.some((row: any) => row.includes(expectedBase) && row.includes(expectedVat))));
      assert.equal((await findGeneratedReportByFileId(tenant, result.fileId, ctx))?.file_id, result.fileId);
      assert.equal(await findGeneratedReportByFileId(otherTenant, result.fileId, ctx), null);
    }
    await query("DELETE FROM bms_user_allowed_locations WHERE tenant_id=$1 AND user_id=$2", [tenant, actor]);
    await query("INSERT INTO bms_user_allowed_locations(tenant_id,user_id,location_id) VALUES($1,$2,$3)", [tenant, actor, branches[1]]);
    for (const file of files) assert.equal(await findGeneratedReportByFileId(tenant, file.id, ctx), null);
  } finally {
    if (created) {
      await query("DELETE FROM bms_generated_reports WHERE tenant_id=$1", [tenant]);
      await query("DELETE FROM bms_audit_log WHERE tenant_id=$1", [tenant]);
      await query("DELETE FROM bms_tax_documents WHERE tenant_id=$1", [tenant]);
      await query("DELETE FROM bms_expense_documents WHERE tenant_id=$1", [tenant]);
      await query("DELETE FROM bms_orders WHERE tenant_id=$1", [tenant]);
      await query("DELETE FROM bms_user_allowed_locations WHERE tenant_id=$1", [tenant]);
      await query("DELETE FROM users WHERE tenant_id=$1", [tenant]);
      await query("DELETE FROM bms_locations WHERE tenant_id=$1", [tenant]);
      await query("DELETE FROM bms_store_profile WHERE tenant_id=$1", [tenant]);
      for (const file of files) {
        const { deleteStoredFile } = await import("../apps/web/lib/storage.ts");
        await deleteStoredFile(file.relpath);
        await query("DELETE FROM files WHERE id=$1", [file.id]);
      }
      await query("DELETE FROM bms_tenants WHERE id IN ($1,$2)", [tenant, otherTenant]);
    }
    rmSync(storageDir, { recursive: true, force: true });
    if (originalStorageDir === undefined) delete process.env.STORAGE_DIR;
    else process.env.STORAGE_DIR = originalStorageDir;
  }
});
