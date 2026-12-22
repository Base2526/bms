// Synthetic shops for scripts/run-db-suite.mjs: one business-plan default shop, one other tenant,
// staff, products and customers. Every row is FAKE; the runner clones this database per contract.
import { query } from "../../apps/web/lib/db.ts";
import { provisionTestShop } from "../../apps/web/lib/bms/testShop.ts";
import { seedFakeCustomers, seedFakeProducts, seedFakeStaff } from "../../apps/web/lib/bms/devSeed.ts";

const DEFAULT_TENANT = "11111111-1111-1111-1111-111111111111";
if (process.env.POSTGRES_HOST !== "127.0.0.1" || process.env.POSTGRES_DB !== "bms_db_suite_test") {
  throw new Error("db-suite-seed only writes to the throwaway database run-db-suite.mjs created");
}

await query(`UPDATE bms_tenants SET plan='business', created_at='2020-01-01' WHERE id=$1`, [DEFAULT_TENANT]);
await query(
  `INSERT INTO bms_store_profile(tenant_id,business_type,business_archetype,currency) VALUES($1,'retail','mini_mart','THB')
   ON CONFLICT (tenant_id) DO UPDATE SET business_archetype='mini_mart', currency='THB'`, [DEFAULT_TENANT]);
await query(
  `INSERT INTO bms_locations(tenant_id,code,name,branch_code,is_head_office)
   SELECT $1,'MAIN','FAKE main','00000',TRUE WHERE NOT EXISTS (SELECT 1 FROM bms_locations WHERE tenant_id=$1)`, [DEFAULT_TENANT]);

const shop: any = await provisionTestShop({ name: "FAKE other shop", businessArchetype: "mini_mart", planCode: "business" } as any);
const other = shop.tenantId ?? shop.tenant?.id;
await query(
  `INSERT INTO users(name,email,role,role_id,tenant_id,password_hash,fake_test,is_platform_admin)
   SELECT 'FAKE admin','fake-admin@example.invalid',role,role_id,$1,password_hash,TRUE,TRUE
     FROM users WHERE tenant_id=$2 ORDER BY id LIMIT 1`, [DEFAULT_TENANT, other]);
await seedFakeStaff(DEFAULT_TENANT, 4, undefined, "mini_mart");
await seedFakeStaff(other, 2, undefined, "mini_mart");
await seedFakeProducts(DEFAULT_TENANT, 8, "mini_mart");
await seedFakeCustomers(DEFAULT_TENANT, 4);
process.exit(0);
