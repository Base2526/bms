// Sell a buffet package on a restaurant bill (10.178). Adds ordinary check items at the current server price,
// so discount, promotion, kitchen, split, merge, payment and return keep working exactly as for any dish.
// Heads are NON_STOCK: food cost comes from stock issued to the round, never from a recipe per head.
import type { PoolClient } from "pg";
import { getClient } from "@/lib/db";
import { auditBuffet, sha, UUID } from "./buffetCommon";
import { buffetHeadSkus } from "./buffetHeadSkus";
import { buffetSaleBlock, readPackages, storeClock, type BuffetDefinition } from "./buffetPackages";
import { lockRestaurantCheckInTx } from "./restaurantCheckLock";
import { getRestaurantCheck, insertStaffCheckItemInTx, resolveRestaurantCheckItemRequest, withCheckLock } from "./restaurantPos";
import { RestaurantCheckError } from "./restaurantPosErrors";
import { beginTenantTx } from "./tenant";

const MESSAGES = {
  INVALID: "ข้อมูลบุฟเฟต์ไม่ครบ กรุณาเลือกใหม่ / Buffet selection is incomplete. Choose again.",
  NOT_INSTALLED: "ระบบบุฟเฟต์ยังไม่พร้อมใช้ / Buffet is not available on this system yet.",
  NOT_FOUND: "ไม่พบแพ็กเกจบุฟเฟต์นี้ / Buffet package not found.",
  CHANGED: "แพ็กเกจหรือราคาเปลี่ยนแล้ว กรุณาเปิดเลือกใหม่ / The package or price changed. Open it again to review.",
  NOT_AT_THIS_BRANCH: "แพ็กเกจนี้ไม่ขายที่สาขานี้ / This package is not sold at this branch.",
  OUTSIDE_SALE_DATES: "อยู่นอกช่วงวันที่ขาย / Outside the sale dates.",
  NOT_ON_THIS_DAY: "แพ็กเกจนี้ไม่ขายวันนี้ / Not sold today.",
  OUTSIDE_SALE_HOURS: "อยู่นอกเวลาขาย / Outside the sale hours.",
  NO_PRICE: "แพ็กเกจนี้ยังไม่ได้ตั้งราคา / This package has no price yet.",
  CHOOSE_ROUND: "มีรอบบริการเปิดอยู่หลายรอบ กรุณาเลือกรอบ / Several service rounds are open. Choose one.",
  ROUND_NOT_OPEN: "รอบบริการนี้ปิดแล้ว กรุณาเลือกใหม่ / This service round is closed. Choose again.",
  CHECK_NOT_OPEN: "บิลนี้ไม่อยู่ในสถานะที่เพิ่มอาหารได้",
  REQUEST_REUSED: "คำขอนี้ถูกใช้ไปแล้ว กรุณาเลือกใหม่ / This request was already used. Choose again.",
} as const;
const refuse = (code: keyof typeof MESSAGES): never => { throw new RestaurantCheckError(MESSAGES[code]); };
const satang = (value: number) => Math.round(value * 100);

/** Web can be deployed before 10.178; the normal restaurant POS must not notice. */
async function installed(c: PoolClient) {
  return (await c.query<{ present: boolean }>("SELECT to_regclass('bms_buffet_admissions') IS NOT NULL AS present")).rows[0].present;
}
/** Last night's round still takes guests until this shop time. After it, a round nobody closed must not collect today's. */
const LATE_ROUND_UNTIL = "06:00";
const openRounds = async (c: PoolClient, tenantId: string, locationId: string, now: { date: string; time: string }) => (await c.query<{ id: string; title: string; service_date: string; packages: string[] }>(
  `SELECT r.id,r.title,r.service_date::text AS service_date,array_agg(p.package_id::text) AS packages FROM bms_buffet_runs r
     JOIN bms_buffet_run_packages p ON p.tenant_id=r.tenant_id AND p.run_id=r.id
    WHERE r.tenant_id=$1 AND r.location_id=$2 AND r.status='OPEN' AND r.service_date BETWEEN $3::date-$4::int AND $3::date
    GROUP BY r.id ORDER BY r.service_date DESC,r.opened_at DESC`, [tenantId, locationId, now.date, now.time < LATE_ROUND_UNTIL ? 1 : 0])).rows;

async function pricedLines(c: PoolClient, tenantId: string, locationId: string, d: BuffetDefinition) {
  const price = async (sku: string, size: string) => {
    try { return (await resolveRestaurantCheckItemRequest(tenantId, locationId, { sku, size, packQty: 1 }, c, { buffetHead: true })).packPrice; }
    catch (error) { if (error instanceof RestaurantCheckError) return null; throw error; }
  };
  const tiers = [], surcharges = [];
  for (const t of d.tiers) tiers.push({ code: t.code, label: t.label, labelEn: t.labelEn, kind: t.kind, sku: t.sku, size: t.size, price: await price(t.sku, t.size) });
  for (const s of d.surcharges) surcharges.push({ sku: s.sku, size: s.size, label: s.label, labelEn: s.labelEn, price: await price(s.sku, s.size) });
  return { tiers, surcharges };
}

export async function posBuffetCatalog(tenantId: string, locationId: string, checkId: string | null) {
  const c = await getClient();
  try {
    await beginTenantTx(c, tenantId);
    if (!(await installed(c))) { await c.query("COMMIT"); return { packages: [], rounds: [], headSkus: [], onCheck: [] }; }
    const all = await readPackages(c, tenantId, { activeOnly: true }), now = await storeClock(c, tenantId), packages = [];
    for (const p of all) {
      const blocked = buffetSaleBlock(p.definition, locationId, now);
      if (blocked === "NOT_AT_THIS_BRANCH") continue;
      packages.push({ id: p.id, version: p.version, name: p.name, nameEn: p.nameEn, kind: p.kind, diningMinutes: p.definition.diningMinutes, note: p.definition.note,
        blocked, blockedMessage: blocked ? MESSAGES[blocked as keyof typeof MESSAGES] : null, ...await pricedLines(c, tenantId, locationId, p.definition) });
    }
    const rounds = await openRounds(c, tenantId, locationId, now);
    const onCheck = checkId && UUID.test(checkId) ? (await c.query(`SELECT p.name,p.name_en,v.definition->>'diningMinutes' AS minutes,min(a.created_at) AS started_at,
        SUM(a.qty) FILTER (WHERE a.line_kind='HEAD')::int AS heads,(array_agg(r.title))[1] AS round
      FROM bms_buffet_admissions a JOIN bms_restaurant_check_items i ON i.tenant_id=a.tenant_id AND i.id=a.check_item_id
      JOIN bms_restaurant_checks k ON k.tenant_id=i.tenant_id AND k.id=i.check_id
      JOIN bms_buffet_packages p ON p.tenant_id=a.tenant_id AND p.id=a.package_id
      JOIN bms_buffet_package_versions v ON v.tenant_id=a.tenant_id AND v.package_id=a.package_id AND v.version=a.package_version
      LEFT JOIN bms_buffet_runs r ON r.tenant_id=a.tenant_id AND r.id=a.run_id
      WHERE a.tenant_id=$1 AND k.location_id=$2 AND k.id=$3 AND i.status<>'CANCELLED' GROUP BY p.id,p.name,p.name_en,v.definition->>'diningMinutes' ORDER BY min(a.created_at)`, [tenantId, locationId, checkId])).rows : [];
    await c.query("COMMIT");
    return { packages, rounds: rounds.map(r => ({ id: r.id, title: r.title, serviceDate: r.service_date, packageIds: r.packages })),
      // The menu grid leaves these out, so a head cannot be sold without its package.
      headSkus: [...await buffetHeadSkus(tenantId, c)],
      onCheck: onCheck.map(r => ({ name: r.name, nameEn: r.name_en, heads: r.heads ?? 0, round: r.round, startedAt: new Date(r.started_at).toISOString(),
        endsAt: r.minutes ? new Date(new Date(r.started_at).getTime() + Number(r.minutes) * 60_000).toISOString() : null })) };
  } catch (error) { try { await c.query("ROLLBACK"); } catch {} throw error; } finally { c.release(); }
}

type Pick = { key: string; qty: number };
const picks = (value: unknown, key: (row: any) => string): Pick[] => {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > 40) return refuse("INVALID");
  const out = value.filter(r => Number(r?.qty) !== 0).map(r => ({ key: key(r), qty: Number(r?.qty) }));
  if (out.some(r => !Number.isInteger(r.qty) || r.qty < 1 || r.qty > 500) || new Set(out.map(r => r.key)).size !== out.length) return refuse("INVALID");
  return out;
};
export async function addBuffetToCheck(input: { tenantId: string; locationId: string; checkId: string; actorUserId: string; body: Record<string, unknown> }) {
  const { tenantId, locationId, checkId, actorUserId, body } = input;
  const requestId = String(body.requestId ?? "").toLowerCase(), packageId = String(body.packageId ?? "").toLowerCase(), wantedRun = body.runId ? String(body.runId).toLowerCase() : null;
  if (!UUID.test(requestId) || !UUID.test(packageId) || !UUID.test(checkId) || (wantedRun && !UUID.test(wantedRun))) refuse("INVALID");
  const heads = picks(body.heads, r => String(r?.code ?? "")), extras = picks(body.surcharges, r => JSON.stringify([String(r?.sku ?? ""), String(r?.size ?? "")]));
  if (!heads.length && !extras.length) refuse("INVALID");
  const hash = sha({ checkId, locationId, packageId, version: body.packageVersion, wantedRun, heads, extras, total: body.expectedTotal });
  return withCheckLock(tenantId, checkId, async () => {
    const c = await getClient();
    try {
      await beginTenantTx(c, tenantId, { editorId: actorUserId });
      if (!(await installed(c))) refuse("NOT_INSTALLED");
      await lockRestaurantCheckInTx(c, tenantId, checkId);
      await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 1078))", [`${tenantId}:${requestId}`]);
      const prior = (await c.query("SELECT payload_hash FROM bms_buffet_requests WHERE tenant_id=$1 AND request_key=$2", [tenantId, requestId])).rows[0];
      if (prior) {
        if (prior.payload_hash !== hash) refuse("REQUEST_REUSED");
        await c.query("COMMIT");
        return getRestaurantCheck(tenantId, checkId);
      }
      if (!(await c.query("SELECT 1 FROM bms_restaurant_checks WHERE tenant_id=$1 AND id=$2 AND location_id=$3 AND status='OPEN' FOR UPDATE", [tenantId, checkId, locationId])).rowCount) refuse("CHECK_NOT_OPEN");
      const pack = (await readPackages(c, tenantId, { activeOnly: true, ids: [packageId] }))[0] ?? refuse("NOT_FOUND");
      if (pack.version !== Number(body.packageVersion)) refuse("CHANGED");
      const now = await storeClock(c, tenantId), blocked = buffetSaleBlock(pack.definition, locationId, now);
      if (blocked) refuse(blocked as keyof typeof MESSAGES);
      const rounds = (await openRounds(c, tenantId, locationId, now)).filter(r => r.packages.includes(packageId));
      if (wantedRun && !rounds.some(r => r.id === wantedRun)) refuse("ROUND_NOT_OPEN");
      if (!wantedRun && rounds.length > 1) refuse("CHOOSE_ROUND");
      const runId = wantedRun ?? rounds[0]?.id ?? null;
      // Closing the round waits for this bill line, so no guest lands in a round after it closed.
      if (runId && !(await c.query("SELECT 1 FROM bms_buffet_runs WHERE tenant_id=$1 AND id=$2 AND status='OPEN' FOR SHARE", [tenantId, runId])).rowCount) refuse("ROUND_NOT_OPEN");
      const lines = [
        ...heads.map(h => { const t = pack.definition.tiers.find(x => x.code === h.key) ?? refuse("CHANGED"); return { kind: "HEAD", sku: t.sku, size: t.size, label: t.label, code: t.code, tierKind: t.kind, weight: t.costWeightBps, qty: h.qty }; }),
        ...extras.map(e => { const s = pack.definition.surcharges.find(x => JSON.stringify([x.sku, x.size]) === e.key) ?? refuse("CHANGED"); return { kind: "SURCHARGE", sku: s.sku, size: s.size, label: s.label, code: null, tierKind: null, weight: 10000, qty: e.qty }; }),
      ];
      const resolved = [];
      let total = 0;
      for (const line of lines) {
        const item = await resolveRestaurantCheckItemRequest(tenantId, locationId, { sku: line.sku, size: line.size, packQty: line.qty }, c, { buffetHead: true });
        if (item.packPrice == null) refuse("NO_PRICE");
        if (item.sku !== line.sku || item.size !== line.size || item.baseQty !== 1) refuse("CHANGED");
        total += satang(item.packPrice!) * line.qty; resolved.push(item);
      }
      if (total !== satang(Number(body.expectedTotal))) refuse("CHANGED");
      for (const [i, line] of lines.entries()) {
        const itemId = await insertStaffCheckItemInTx(c, { tenantId, checkId, actorUserId }, resolved[i]);
        await c.query(`INSERT INTO bms_buffet_admissions(tenant_id,location_id,check_item_id,package_id,package_version,run_id,line_kind,tier_code,tier_kind,cost_weight_bps,label,qty,unit_price,created_by)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`, [tenantId, locationId, itemId, packageId, pack.version, runId, line.kind, line.code, line.tierKind, line.weight, line.label, line.qty, resolved[i].packPrice, actorUserId]);
      }
      await c.query(`UPDATE bms_restaurant_checks k SET guest_count=LEAST(500,GREATEST(k.guest_count,(SELECT COALESCE(SUM(a.qty),0)::int FROM bms_buffet_admissions a
          JOIN bms_restaurant_check_items i ON i.tenant_id=a.tenant_id AND i.id=a.check_item_id WHERE a.tenant_id=k.tenant_id AND i.check_id=k.id AND i.status<>'CANCELLED' AND a.line_kind='HEAD'))),updated_at=now()
        WHERE k.tenant_id=$1 AND k.id=$2`, [tenantId, checkId]);
      await c.query("INSERT INTO bms_buffet_requests(tenant_id,request_key,action,payload_hash,result,created_by) VALUES($1,$2,'pos.add',$3,$4::jsonb,$5)", [tenantId, requestId, hash, JSON.stringify({ checkId }), actorUserId]);
      await auditBuffet(c, tenantId, actorUserId, "sold_on_check", checkId, { packageId, version: pack.version, runId, heads: heads.reduce((n, h) => n + h.qty, 0), lines: lines.length });
      await c.query("COMMIT");
      return getRestaurantCheck(tenantId, checkId);
    } catch (error) { try { await c.query("ROLLBACK"); } catch {} throw error; } finally { c.release(); }
  });
}
