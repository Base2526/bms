// =============================================================
// BMS CRM — customers service (tenant-scoped)
// =============================================================

import type { PoolClient } from "pg";
import { query, getClient } from "@/lib/db";
import { beginTenantTx } from "./tenant";
import { normalizeProvince } from "./shippingZones";
import { normalizeCustomerIdentity } from "./customerIdentity";
import { validateCustomerMergeReview, readCustomerMergeSnapshot, assertCustomerMergePreview,
  customerMergeAuditMeta, type CustomerMergeActor } from "./customerMergeReview";
import { resolveThaiAddressCodesInTx, resolveThaiAddressTextInTx, type ThaiAddressCodes } from "./thaiAddress";

const PAID_STATUSES = ["PAID", "PACKING", "SHIPPED", "COMPLETED"];
const MARKETPLACE_CHECKOUT_CHANNELS = new Set([
  "lazada", "shopee", "grabfood", "lineman", "foodpanda",
]);
const CUSTOMER_SAFE_ADDRESS_LABELS = new Set([
  "บ้าน",
  "ที่ทำงาน",
  "คอนโด",
  "หอพัก",
  "home",
  "office",
  "condo",
]);

export type CustomerCheckoutMissingField =
  | "recipientName"
  | "phone"
  | "shippingAddress";

export type CustomerCheckoutStatus = {
  customerFound: boolean;
  marketplaceManaged: boolean;
  requiresShippingDetails: boolean;
  hasRecipientName: boolean;
  hasPhone: boolean;
  hasShippingAddress: boolean;
  shippingAddressCount: number;
  defaultAddressLabel: string | null;
  missingFields: CustomerCheckoutMissingField[];
};

export type SaveCustomerCheckoutDetailsInput = {
  recipientName?: string | null;
  phone?: string | null;
  shippingAddress?: string | null;
  addressLabel?: string | null;
  /** จังหวัด/รหัสไปรษณีย์ปลายทาง (7.47) — ใช้คิดค่าส่งตามโซน ไม่บังคับกรอก */
  province?: string | null;
  postcode?: string | null;
  provinceCode?: string | null;
  districtCode?: string | null;
  subdistrictCode?: string | null;
};

function cleanOptional(value: string | null | undefined): string | null {
  const cleaned = String(value ?? "").trim();
  return cleaned || null;
}

function customerSafeAddressLabel(value: string | null | undefined): string | null {
  const label = cleanOptional(value);
  return label && CUSTOMER_SAFE_ADDRESS_LABELS.has(label.toLocaleLowerCase())
    ? label
    : null;
}

function checkoutStatusFromRow(
  channel: string,
  customerRef: string | null | undefined,
  row?: {
    name: string;
    phone: string | null;
    shipping_address_count: string | number;
    default_address_label: string | null;
  }
): CustomerCheckoutStatus {
  const marketplaceManaged = MARKETPLACE_CHECKOUT_CHANNELS.has(channel);
  const normalizedName = cleanOptional(row?.name);
  const normalizedRef = cleanOptional(customerRef);
  const hasRecipientName = Boolean(
    normalizedName &&
      (!normalizedRef ||
        normalizedName.toLocaleLowerCase() !== normalizedRef.toLocaleLowerCase())
  );
  const hasPhone = Boolean(cleanOptional(row?.phone));
  const shippingAddressCount = Number(row?.shipping_address_count ?? 0);
  const hasShippingAddress = shippingAddressCount > 0;
  const missingFields: CustomerCheckoutMissingField[] = [];

  if (!marketplaceManaged) {
    if (!hasRecipientName) missingFields.push("recipientName");
    if (!hasPhone) missingFields.push("phone");
    if (!hasShippingAddress) missingFields.push("shippingAddress");
  }

  return {
    customerFound: Boolean(row),
    marketplaceManaged,
    requiresShippingDetails: !marketplaceManaged,
    hasRecipientName,
    hasPhone,
    hasShippingAddress,
    shippingAddressCount,
    defaultAddressLabel: customerSafeAddressLabel(row?.default_address_label),
    missingFields,
  };
}

/**
 * Customer-safe checkout status. It deliberately returns only completeness and an optional
 * address label, not the customer's raw name, phone number, or address.
 */
export async function getCustomerCheckoutStatus(
  tenantId: string,
  channel: string,
  customerRef?: string | null
): Promise<CustomerCheckoutStatus> {
  if (!customerRef) return checkoutStatusFromRow(channel, customerRef);

  const result = await query<{
    name: string;
    phone: string | null;
    shipping_address_count: string;
    default_address_label: string | null;
  }>(
    `SELECT c.name,
            c.phone,
            COUNT(a.id) AS shipping_address_count,
            (ARRAY_AGG(a.label ORDER BY a.is_default DESC, a.id)
              FILTER (WHERE a.id IS NOT NULL))[1] AS default_address_label
       FROM bms_customer_identities ci
       JOIN bms_customers c
         ON c.tenant_id = ci.tenant_id
        AND c.id = ci.customer_id
        AND c.deleted_at IS NULL
       LEFT JOIN bms_customer_addresses a
         ON a.tenant_id = c.tenant_id
        AND a.customer_id = c.id
        AND a.address_type = 'shipping'
      WHERE ci.tenant_id = $1
        AND ci.channel = $2
        AND ci.external_ref = $3
      GROUP BY c.id, c.name, c.phone
      LIMIT 1`,
    [tenantId, channel, customerRef]
  );

  return checkoutStatusFromRow(channel, customerRef, result.rows[0]);
}

/**
 * Save only delivery details explicitly supplied by the current channel identity.
 * Existing values are retained when omitted, and a repeated address is selected instead of
 * creating a duplicate row.
 */
export async function saveCustomerCheckoutDetails(
  tenantId: string,
  channel: string,
  customerRef: string,
  input: SaveCustomerCheckoutDetailsInput,
  auditActor?: string | null,
): Promise<{ customerId: string; status: CustomerCheckoutStatus }> {
  const recipientName = cleanOptional(input.recipientName);
  const phone = cleanOptional(input.phone);
  const shippingAddress = cleanOptional(input.shippingAddress);
  const addressLabel = cleanOptional(input.addressLabel);
  const province = normalizeProvince(cleanOptional(input.province));
  const postcode = cleanOptional(input.postcode);

  if (postcode && !/^\d{5}$/.test(postcode)) {
    throw new Error("รหัสไปรษณีย์ต้องเป็นเลข 5 หลัก");
  }
  if (!recipientName && !phone && !shippingAddress) {
    throw new Error("ต้องระบุข้อมูลจัดส่งอย่างน้อย 1 รายการ");
  }
  if (recipientName && (recipientName.length < 2 || recipientName.length > 120)) {
    throw new Error("ชื่อผู้รับต้องมี 2-120 ตัวอักษร");
  }
  if (phone && (!/^[0-9+\-()\s]{8,30}$/.test(phone) || phone.replace(/\D/g, "").length < 8)) {
    throw new Error("เบอร์โทรศัพท์ไม่ถูกต้อง");
  }
  if (shippingAddress && (shippingAddress.length < 10 || shippingAddress.length > 1000)) {
    throw new Error("ที่อยู่จัดส่งต้องมี 10-1000 ตัวอักษร");
  }
  if (addressLabel && addressLabel.length > 80) {
    throw new Error("ชื่อที่อยู่ต้องไม่เกิน 80 ตัวอักษร");
  }

  const client = await getClient();
  let customerId: string | null = null;
  try {
    await beginTenantTx(client, tenantId);
    customerId = await resolveOrCreateCustomer(client, tenantId, channel, customerRef);
    if (!customerId) throw new Error("ไม่พบตัวตนลูกค้า");

    if (recipientName || phone) {
      await client.query(
        `UPDATE bms_customers
            SET name = COALESCE($3, name),
                phone = COALESCE($4, phone),
                updated_at = now()
          WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
        [tenantId, customerId, recipientName, phone]
      );
    }

    if (shippingAddress) {
      const existing = await client.query<{ id: string }>(
        `SELECT id
           FROM bms_customer_addresses
          WHERE tenant_id = $1
            AND customer_id = $2
            AND address_type = 'shipping'
            AND LOWER(BTRIM(address)) = LOWER(BTRIM($3))
          ORDER BY is_default DESC, id
          LIMIT 1`,
        [tenantId, customerId, shippingAddress]
      );
      const hasStructuredInput = Boolean(
        input.provinceCode || input.districtCode || input.subdistrictCode
      );
      // Re-selecting an existing legacy address must remain valid. Resolve master data only when
      // the caller supplied codes, or when this is a genuinely new free-text address from chat.
      const structured = hasStructuredInput
        ? await resolveThaiAddressCodesInTx(client, input)
        : existing.rows[0]
          ? null
          : await resolveThaiAddressTextInTx(client, shippingAddress, { province, postcode });
      if (!existing.rows[0] && !structured) throw new Error("กรุณาเลือกจังหวัด อำเภอ และตำบล");

      await client.query(
        `UPDATE bms_customer_addresses
            SET is_default = false
          WHERE tenant_id = $1
            AND customer_id = $2
            AND address_type = 'shipping'`,
        [tenantId, customerId]
      );

      if (existing.rows[0]) {
        if (structured) {
          await client.query(
            `UPDATE bms_customer_addresses
                SET label = COALESCE($3, label),
                    province=$4,district=$5,subdistrict=$6,postcode=$7,
                    province_code=$8,district_code=$9,subdistrict_code=$10,
                    is_default = true
              WHERE tenant_id = $1 AND id = $2`,
            [tenantId, existing.rows[0].id, addressLabel, structured.province, structured.district,
              structured.subdistrict, structured.postcode, structured.provinceCode,
              structured.districtCode, structured.subdistrictCode]
          );
        } else {
          await client.query(
            `UPDATE bms_customer_addresses
                SET label = COALESCE($3, label), is_default = true
              WHERE tenant_id = $1 AND id = $2`,
            [tenantId, existing.rows[0].id, addressLabel]
          );
        }
      } else {
        if (!structured) throw new Error("กรุณาเลือกจังหวัด อำเภอ และตำบล");
        await client.query(
          `INSERT INTO bms_customer_addresses
             (tenant_id,customer_id,label,address,is_default,address_type,province,district,subdistrict,postcode,province_code,district_code,subdistrict_code)
           VALUES ($1,$2,$3,$4,true,'shipping',$5,$6,$7,$8,$9,$10,$11)`,
          [tenantId, customerId, addressLabel, shippingAddress, structured.province,
            structured.district, structured.subdistrict, structured.postcode,
            structured.provinceCode, structured.districtCode, structured.subdistrictCode]
        );
      }
    } else if (province || postcode) {
      // ส่งมาแค่จังหวัด/ไปรษณีย์ (ไม่ได้แก้ที่อยู่) → เติมให้แถวที่อยู่ default เดิม
      await client.query(
        `UPDATE bms_customer_addresses
            SET province = COALESCE($3, province), postcode = COALESCE($4, postcode)
          WHERE tenant_id = $1 AND id = (
            SELECT id FROM bms_customer_addresses
             WHERE tenant_id = $1 AND customer_id = $2 AND address_type = 'shipping'
             ORDER BY is_default DESC, id LIMIT 1
          )`,
        [tenantId, customerId, province, postcode]
      );
    }

    if (auditActor) {
      await client.query(
        `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
         VALUES ($1, $2, 'customer.checkout_update', $3, $4::jsonb)`,
        [tenantId, auditActor, customerId, JSON.stringify({ fields: [
          recipientName ? "recipientName" : null, phone ? "phone" : null,
          shippingAddress ? "shippingAddress" : null, province ? "province" : null,
          postcode ? "postcode" : null,
        ].filter(Boolean) })]
      );
    }
    await client.query("COMMIT");
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch {}
    throw err;
  } finally {
    client.release();
  }

  const status = await getCustomerCheckoutStatus(tenantId, channel, customerRef);
  return { customerId, status };
}

/** หา/สร้างลูกค้าจาก (tenant, channel, external_ref) ในทรานแซกชันที่ส่ง client มา */
export async function resolveOrCreateCustomer(
  client: PoolClient,
  tenantId: string,
  channel: string,
  externalRef: string | null
): Promise<string | null> {
  const identity = normalizeCustomerIdentity(channel, externalRef);
  if (!identity) return null;
  const { channel: normalizedChannel, customerRef: normalizedRef } = identity;

  const found = await client.query<{ customer_id: string }>(
    `SELECT customer_id FROM bms_customer_identities
      WHERE tenant_id = $1 AND channel = $2 AND external_ref = $3`,
    [tenantId, normalizedChannel, normalizedRef]
  );
  if (found.rowCount && found.rows[0]) return found.rows[0].customer_id;

  const cust = await client.query<{ id: string }>(
    `INSERT INTO bms_customers (tenant_id, name, tags) VALUES ($1, $2, ARRAY['ลูกค้าใหม่']) RETURNING id`,
    [tenantId, normalizedRef]
  );
  const customerId = cust.rows[0].id;
  const insertedIdentity = await client.query<{ customer_id: string }>(
    `INSERT INTO bms_customer_identities (tenant_id, customer_id, channel, external_ref)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (tenant_id, channel, external_ref) DO NOTHING
     RETURNING customer_id`,
    [tenantId, customerId, normalizedChannel, normalizedRef]
  );
  if (insertedIdentity.rows[0]) {
    await linkCustomerOwnedRecordsInTx(
      client,
      tenantId,
      normalizedChannel,
      normalizedRef,
      insertedIdentity.rows[0].customer_id
    );
    return insertedIdentity.rows[0].customer_id;
  }

  // Another webhook may have established the same identity concurrently.
  // Discard this transaction's unused customer row and use the winner so an
  // intake can never be attached to an orphan CRM record.
  const winner = await client.query<{ customer_id: string }>(
    `SELECT customer_id FROM bms_customer_identities
      WHERE tenant_id = $1 AND channel = $2 AND external_ref = $3`,
    [tenantId, normalizedChannel, normalizedRef]
  );
  await client.query(
    `DELETE FROM bms_customers
      WHERE tenant_id = $1 AND id = $2
        AND NOT EXISTS (
          SELECT 1 FROM bms_customer_identities
           WHERE tenant_id = $1 AND customer_id = $2
        )`,
    [tenantId, customerId]
  );
  const winnerId = winner.rows[0]?.customer_id ?? null;
  if (winnerId) {
    await linkCustomerOwnedRecordsInTx(
      client,
      tenantId,
      normalizedChannel,
      normalizedRef,
      winnerId
    );
  }
  return winnerId;
}

async function linkCustomerOwnedRecordsInTx(
  client: PoolClient,
  tenantId: string,
  channel: string,
  customerRef: string,
  customerId: string
): Promise<void> {
  await client.query(
    `UPDATE bms_orders
        SET customer_id = $4, updated_at = now()
      WHERE tenant_id = $1 AND channel = $2 AND customer_ref = $3
        AND customer_id IS NULL`,
    [tenantId, channel, customerRef, customerId]
  );
  await client.query(
    `UPDATE bms_conversations
        SET customer_id = $4, updated_at = now()
      WHERE tenant_id = $1 AND channel = $2 AND customer_ref = $3
        AND customer_id IS NULL`,
    [tenantId, channel, customerRef, customerId]
  );
  await client.query(
    `UPDATE bms_restock_subscriptions
        SET customer_id = $4, updated_at = now()
      WHERE tenant_id = $1 AND channel = $2 AND customer_ref = $3
        AND customer_id IS NULL`,
    [tenantId, channel, customerRef, customerId]
  );
  await client.query(
    `UPDATE bms_pharmacy_assessments assessment
        SET customer_id = $4, updated_at = now()
       FROM bms_conversations conversation
      WHERE assessment.tenant_id = $1
        AND conversation.tenant_id = $1
        AND conversation.channel = $2
        AND conversation.customer_ref = $3
        AND conversation.customer_id = $4
        AND assessment.conversation_id = conversation.id
        AND assessment.customer_id IS NULL`,
    [tenantId, channel, customerRef, customerId]
  );
}

export async function findCustomerIdByIdentity(
  tenantId: string,
  channel?: string | null,
  customerRef?: string | null
): Promise<string | null> {
  const identity = normalizeCustomerIdentity(channel, customerRef);
  if (!identity) return null;
  const res = await query<{ customer_id: string }>(
    `SELECT ci.customer_id
       FROM bms_customer_identities ci
       JOIN bms_customers customer
         ON customer.tenant_id = ci.tenant_id
        AND customer.id = ci.customer_id
        AND customer.deleted_at IS NULL
      WHERE ci.tenant_id = $1 AND ci.channel = $2 AND ci.external_ref = $3
      LIMIT 1`,
    [tenantId, identity.channel, identity.customerRef]
  );
  return res.rows[0]?.customer_id ?? null;
}

/**
 * Establish the shared canonical CRM customer for commerce and pharmacy flows.
 * New identities also claim any older unlinked records with the same channel key;
 * deployment migration 7.74 performs the equivalent backfill for existing identities.
 */
export async function ensureCustomerForIdentity(
  tenantId: string,
  channel: string,
  externalRef: string | null | undefined
): Promise<string | null> {
  const identity = normalizeCustomerIdentity(channel, externalRef);
  if (!identity) return null;
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);
    const customerId = await resolveOrCreateCustomer(
      client,
      tenantId,
      identity.channel,
      identity.customerRef
    );
    if (!customerId) {
      await client.query("ROLLBACK");
      return null;
    }
    await client.query("COMMIT");
    return customerId;
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

export async function listCustomers(
  tenantId: string,
  search = "",
  limit = 50,
  offset = 0,
  enrolledLocationId?: string | null,
  allowedLocationIds: string[] | null = null
) {
  const s = search.trim();
  const res = await query(
    `SELECT c.tenant_id, c.id, c.name, c.phone, c.note, c.tags, c.created_at,
            COALESCE(agg.order_count, 0) AS order_count,
            COALESCE(agg.total_spent, 0) AS total_spent
       FROM bms_customers c
       LEFT JOIN (
         SELECT customer_id,
                COUNT(*) FILTER (WHERE status = ANY($5)) AS order_count,
                SUM(total_amount) FILTER (WHERE status = ANY($5)) AS total_spent
           FROM bms_orders WHERE tenant_id = $1 AND customer_id IS NOT NULL
            AND ($7::uuid[] IS NULL OR location_id = ANY($7::uuid[]))
          GROUP BY customer_id
       ) agg ON agg.customer_id = c.id
      WHERE c.tenant_id = $1 AND c.deleted_at IS NULL
        AND ($2 = '' OR c.name ILIKE '%'||$2||'%' OR c.phone ILIKE '%'||$2||'%')
        AND ($6::uuid IS NULL OR c.enrolled_location_id = $6)
      ORDER BY c.created_at DESC
      LIMIT $3 OFFSET $4`,
    [
      tenantId,
      s,
      Math.min(Math.max(limit, 1), 200),
      Math.max(offset, 0),
      PAID_STATUSES,
      enrolledLocationId ?? null,
      allowedLocationIds,
    ]
  );
  return res.rows;
}

export async function getCustomer(tenantId: string, id: string, allowedLocationIds: string[] | null = null) {
  const res = await query(
    `SELECT c.tenant_id, c.id, c.name, c.phone, c.note, c.tags, c.created_at,
            COALESCE(agg.order_count, 0) AS order_count,
            COALESCE(agg.total_spent, 0) AS total_spent
       FROM bms_customers c
       LEFT JOIN (
         SELECT customer_id,
                COUNT(*) FILTER (WHERE status = ANY($3)) AS order_count,
                SUM(total_amount) FILTER (WHERE status = ANY($3)) AS total_spent
           FROM bms_orders WHERE tenant_id = $1 AND ($4::uuid[] IS NULL OR location_id = ANY($4::uuid[]))
          GROUP BY customer_id
       ) agg ON agg.customer_id = c.id
      WHERE c.tenant_id = $1 AND c.id = $2 AND c.deleted_at IS NULL`,
    [tenantId, id, PAID_STATUSES, allowedLocationIds]
  );
  return res.rows[0] ?? null;
}

export async function resolveActiveCustomerId(
  tenantId: string,
  customerId?: string | null,
  opts?: { channel?: string | null; customerRef?: string | null }
): Promise<string | null> {
  if (opts?.channel && opts?.customerRef) {
    const byIdentity = await query<{ customer_id: string }>(
      `SELECT ci.customer_id
         FROM bms_customer_identities ci
         JOIN bms_customers c ON c.id = ci.customer_id
        WHERE ci.tenant_id = $1
          AND ci.channel = $2
          AND ci.external_ref = $3
          AND c.deleted_at IS NULL
        LIMIT 1`,
      [tenantId, opts.channel, opts.customerRef]
    );
    if (byIdentity.rows[0]?.customer_id) return byIdentity.rows[0].customer_id;
  }

  if (!customerId) return null;

  const current = await query<{ id: string }>(
    `SELECT id FROM bms_customers WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL LIMIT 1`,
    [tenantId, customerId]
  );
  return (current.rowCount ?? 0) > 0 && current.rows[0] ? current.rows[0].id : null;
}

/**
 * What a customer bought. The customer belongs to the whole shop, the orders to their branches: staff
 * limited to branches pass them here and in the reads below, `null` means every branch.
 */
export async function customerOrders(tenantId: string, customerId: string, allowedLocationIds: string[] | null = null) {
  const res = await query(
    `SELECT id, channel, customer_ref, customer_id, status, total_amount, created_at, updated_at
       FROM bms_orders WHERE tenant_id = $1 AND customer_id = $2
        AND ($3::uuid[] IS NULL OR location_id = ANY($3::uuid[])) ORDER BY created_at DESC`,
    [tenantId, customerId, allowedLocationIds]
  );
  return res.rows;
}

/** Read saved bill lines and ledger evidence, never today's catalog or earn settings. */
export async function customerOrderDetail(
  tenantId: string, customerId: string, orderId: string, allowedLocationIds: string[] | null = null
) {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);
    const detail = await customerOrderDetailInTx(client, tenantId, customerId, orderId, allowedLocationIds);
    await client.query("COMMIT");
    return detail;
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

export async function customerOrderDetailInTx(
  client: Pick<PoolClient, "query">, tenantId: string, customerId: string, orderId: string,
  allowedLocationIds: string[] | null = null
) {
  const res = await client.query(
    `SELECT o.id, o.total_amount AS "orderAmount", o.discount_amount AS "discountAmount",
       o.shipping_fee AS "shippingAmount", o.vat_amount AS "vatAmount",
       o.rounding_amount AS "roundingAmount",
       o.total_amount + COALESCE(o.shipping_fee, 0) AS "totalAmount",
       COALESCE((SELECT jsonb_agg(jsonb_build_object(
         'kind', 'PRODUCT', 'label', COALESCE(i.product_name, i.product_sku),
         'sku', i.product_sku, 'size', i.size, 'qty', i.qty,
         'saleQty', COALESCE(i.pack_qty, i.qty), 'unitName', i.pack_unit_name,
         'unitAmount', i.receipt_unit_price, 'lineAmount', i.line_amount) ORDER BY i.id)
         FROM bms_order_items i WHERE i.tenant_id = o.tenant_id AND i.order_id = o.id), '[]'::jsonb)
       || COALESCE((SELECT jsonb_agg(jsonb_build_object(
         'kind', 'SERVICE', 'label', e.label, 'sku', NULL, 'size', NULL, 'qty', e.qty,
         'saleQty', e.qty, 'unitName', NULL,
         'unitAmount', e.unit_amount, 'lineAmount', e.qty * e.unit_amount) ORDER BY e.id)
         FROM bms_order_extra_lines e WHERE e.tenant_id = o.tenant_id AND e.order_id = o.id), '[]'::jsonb)
       || COALESCE((SELECT jsonb_agg(jsonb_build_object(
         'kind', 'OPEN_ITEM', 'label', i.label, 'sku', NULL, 'size', NULL, 'qty', i.qty,
         'saleQty', i.qty, 'unitName', 'ชิ้น',
         'unitAmount', i.unit_amount, 'lineAmount', i.line_amount) ORDER BY i.id)
         FROM bms_order_open_items i WHERE i.tenant_id = o.tenant_id AND i.order_id = o.id), '[]'::jsonb) AS lines,
       COALESCE((SELECT jsonb_agg(jsonb_build_object('kind', l.kind, 'points', l.points) ORDER BY l.created_at, l.id)
         FROM bms_loyalty_ledger l WHERE l.tenant_id = o.tenant_id AND l.order_id = o.id
           AND l.customer_id = o.customer_id AND l.kind IN ('EARN', 'REDEEM', 'REVERSE')), '[]'::jsonb) AS points
     FROM bms_orders o
     JOIN bms_customers c ON c.tenant_id = o.tenant_id AND c.id = o.customer_id AND c.deleted_at IS NULL
     WHERE o.tenant_id = $1 AND o.customer_id = $2 AND o.id = $3
       AND ($4::uuid[] IS NULL OR o.location_id = ANY($4::uuid[]))`,
    [tenantId, customerId, orderId, allowedLocationIds]
  );
  return res.rows[0] ?? null;
}

/** Bounded purchase history for AI/read summaries; the Customer UI keeps the full resolver above. */
export async function customerOrderHistory(
  tenantId: string,
  customerId: string,
  limit = 5,
  offset = 0,
  allowedLocationIds: string[] | null = null
) {
  const boundedLimit = Math.min(Math.max(Math.trunc(limit), 1), 10);
  const boundedOffset = Math.min(Math.max(Math.trunc(offset), 0), 10_000);
  const res = await query(
    `SELECT page.id, page.channel, page.status, page.total_amount, page.created_at,
            counts.total_count, counts.successful_count
       FROM (
         SELECT COUNT(*)::int AS total_count,
                COUNT(*) FILTER (WHERE status = ANY($5))::int AS successful_count
           FROM bms_orders
          WHERE tenant_id = $1 AND customer_id = $2
            AND ($6::uuid[] IS NULL OR location_id = ANY($6::uuid[]))
       ) counts
       LEFT JOIN LATERAL (
         SELECT id, channel, status, total_amount, created_at
           FROM bms_orders
          WHERE tenant_id = $1 AND customer_id = $2
            AND ($6::uuid[] IS NULL OR location_id = ANY($6::uuid[]))
          ORDER BY created_at DESC, id DESC
          LIMIT $3 OFFSET $4
       ) page ON TRUE
      ORDER BY page.created_at DESC, page.id DESC`,
    [tenantId, customerId, boundedLimit, boundedOffset, PAID_STATUSES, allowedLocationIds]
  );
  const totalCount = Number(res.rows[0]?.total_count ?? 0);
  const successfulCount = Number(res.rows[0]?.successful_count ?? 0);
  const orders = res.rows
    .filter((row) => row.id != null)
    .map(({ total_count: _totalCount, successful_count: _successfulCount, ...order }) => order);
  const nextOffset = boundedOffset + orders.length;
  return {
    orders,
    totalCount,
    successfulCount,
    shownCount: orders.length,
    offset: boundedOffset,
    nextOffset: nextOffset < totalCount ? nextOffset : null,
    truncated: nextOffset < totalCount,
  };
}

export async function customerAddresses(tenantId: string, customerId: string) {
  const res = await query(
    `SELECT id, label, address, is_default, province,district,subdistrict,postcode,
            province_code, district_code, subdistrict_code
       FROM bms_customer_addresses
      WHERE tenant_id = $1 AND customer_id = $2 ORDER BY is_default DESC, id`,
    [tenantId, customerId]
  );
  return res.rows;
}

export async function customerIdentities(tenantId: string, customerId: string) {
  const res = await query(
    `SELECT channel, external_ref FROM bms_customer_identities
      WHERE tenant_id = $1 AND customer_id = $2 ORDER BY id`,
    [tenantId, customerId]
  );
  return res.rows;
}

/**
 * ผสานลูกค้าซ้ำ (คนเดียวกันทักมาคนละช่องทาง เลยถูกสร้างเป็นคนละ record)
 * ย้าย identities/orders/addresses/conversations จาก mergeId ไป keepId แล้ว soft-delete mergeId
 * ปลอดภัยเพราะ (tenant_id, channel, external_ref) เป็น UNIQUE — identity หนึ่งอยู่กับลูกค้าได้ทีละคนเท่านั้น จึงไม่มีชนกันตอนย้าย
 */
export async function mergeCustomers(tenantId: string, keepId: string, mergeId: string, confirmation?: CustomerMergeActor) {
  const verified = validateCustomerMergeReview(confirmation);
  if (keepId === mergeId) throw new Error("เลือกลูกค้าที่จะผสานให้ต่างจากลูกค้าหลัก");

  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId, { editorId: verified.actorId, serializable: true });

    const rows = await client.query<{
      id: string;
      name: string;
      phone: string | null;
      email: string | null;
      note: string | null;
      tags: string[];
      preferred_language: string | null;
      timezone: string | null;
      followup_opt_out: boolean;
    }>(
      `SELECT id, name, phone, email, note, tags, preferred_language, timezone, followup_opt_out
         FROM bms_customers
        WHERE tenant_id = $1 AND id = ANY($2) AND deleted_at IS NULL
        ORDER BY id FOR UPDATE`,
      [tenantId, [keepId, mergeId]]
    );
    const keep = rows.rows.find((r) => r.id === keepId);
    const merge = rows.rows.find((r) => r.id === mergeId);
    if (!keep || !merge) {
      await client.query("ROLLBACK");
      throw new Error("ไม่พบลูกค้าที่จะผสาน");
    }

    const snapshot = await readCustomerMergeSnapshot(client, tenantId, keepId, mergeId);
    assertCustomerMergePreview(tenantId, keepId, mergeId, verified, snapshot);

    // Both customer rows are locked, the same authority used by CHAT request creation.
    // Do not merge identities into a state that bypasses the three-active-chat-booking cap.
    const chatPending = await client.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM bms_board_game_waitlist
        WHERE tenant_id = $1 AND customer_id = ANY($2::uuid[])
          AND source = 'CHAT' AND status IN ('REQUESTED','CONFIRMED') AND reserved_for > now()`,
      [tenantId, [keepId, mergeId]]
    );
    if (Number(chatPending.rows[0].count) > 3) {
      throw new Error("กรุณาจัดการคำขอจองจากแชทให้เหลือรวมไม่เกิน 3 รายการก่อนผสานลูกค้า");
    }
    // Keep every reservation attached to the surviving identity. Two live requests for the
    // same appointment need staff resolution first; merging must not silently cancel either.
    const reservationConflict = await client.query(
      `SELECT source.id
         FROM bms_restaurant_waitlist source
         JOIN bms_restaurant_waitlist destination
           ON destination.tenant_id = source.tenant_id
          AND destination.location_id = source.location_id
          AND destination.reserved_for = source.reserved_for
        WHERE source.tenant_id = $1 AND source.customer_id = $2
          AND destination.customer_id = $3
          AND source.source = 'CUSTOMER_AI' AND destination.source = 'CUSTOMER_AI'
          AND source.status IN ('REQUESTED','WAITING','CALLED')
          AND destination.status IN ('REQUESTED','WAITING','CALLED')
        LIMIT 1`,
      [tenantId, mergeId, keepId]
    );
    if (reservationConflict.rowCount) {
      throw new Error("ลูกค้าทั้งสองมีคำขอจองร้านอาหารซ้ำเวลาเดียวกัน กรุณาให้พนักงานตรวจและปิดคำขอซ้ำก่อนรวมข้อมูล");
    }
    await client.query(
      `UPDATE bms_restaurant_waitlist SET customer_id = $3, updated_at = now()
        WHERE tenant_id = $1 AND customer_id = $2`,
      [tenantId, mergeId, keepId]
    );

    await client.query(
      `UPDATE bms_customer_identities SET customer_id = $3
        WHERE tenant_id = $1 AND customer_id = $2`,
      [tenantId, mergeId, keepId]
    );
    await client.query(
      `UPDATE bms_orders SET customer_id = $3
        WHERE tenant_id = $1 AND customer_id = $2`,
      [tenantId, mergeId, keepId]
    );
    await client.query(
      `UPDATE bms_customer_addresses source
          SET is_default = false
        WHERE source.tenant_id = $1
          AND source.customer_id = $2
          AND source.is_default = true
          AND EXISTS (
            SELECT 1
              FROM bms_customer_addresses destination
             WHERE destination.tenant_id = $1
               AND destination.customer_id = $3
               AND destination.address_type = source.address_type
               AND destination.is_default = true
          )`,
      [tenantId, mergeId, keepId]
    );
    await client.query(
      `UPDATE bms_customer_addresses SET customer_id = $3
        WHERE tenant_id = $1 AND customer_id = $2`,
      [tenantId, mergeId, keepId]
    );
    await client.query(
      `WITH ranked AS (
         SELECT id,
                ROW_NUMBER() OVER (
                  PARTITION BY address_type
                  ORDER BY is_default DESC, id
                ) AS position
           FROM bms_customer_addresses
          WHERE tenant_id = $1 AND customer_id = $2
       )
       UPDATE bms_customer_addresses address
          SET is_default = (ranked.position = 1)
         FROM ranked
        WHERE address.id = ranked.id
          AND address.is_default IS DISTINCT FROM (ranked.position = 1)`,
      [tenantId, keepId]
    );
    await client.query(
      `UPDATE bms_conversations SET customer_id = $3
        WHERE tenant_id = $1 AND customer_id = $2`,
      [tenantId, mergeId, keepId]
    );
    await client.query(
      `UPDATE bms_pharmacy_assessments SET customer_id = $3, updated_at = now()
        WHERE tenant_id = $1 AND customer_id = $2`,
      [tenantId, mergeId, keepId]
    );
    await client.query(
      `UPDATE bms_restock_subscriptions SET customer_id = $3, updated_at = now()
        WHERE tenant_id = $1 AND customer_id = $2`,
      [tenantId, mergeId, keepId]
    );
    // Customer-owned modules added after the original merge flow must follow
    // the canonical CRM row too. Otherwise a successful merge makes deposits,
    // no-receipt returns, and store-credit balances disappear from the kept
    // customer's history even though the source row is only soft-deleted.
    await client.query(
      `UPDATE bms_pos_deposits SET customer_id = $3, updated_at = now()
        WHERE tenant_id = $1 AND customer_id = $2`,
      [tenantId, mergeId, keepId]
    );
    await client.query(
      `UPDATE bms_pos_blind_returns SET customer_id = $3
        WHERE tenant_id = $1 AND customer_id = $2`,
      [tenantId, mergeId, keepId]
    );
    await client.query(
      `UPDATE bms_store_credits SET customer_id = $3, updated_at = now()
        WHERE tenant_id = $1 AND customer_id = $2`,
      [tenantId, mergeId, keepId]
    );
    await client.query(
      `UPDATE bms_board_game_member_passes SET customer_id = $3, updated_at = now()
        WHERE tenant_id = $1 AND customer_id = $2`,
      [tenantId, mergeId, keepId]
    );
    // 10.48: identities move to keepId below; their CHAT requests must remain readable by that
    // same customer. Preserve both histories and retry hashes, never cancel a request on merge.
    await client.query(
      `UPDATE bms_board_game_waitlist SET customer_id = $3, updated_at = now()
        WHERE tenant_id = $1 AND customer_id = $2 AND source = 'CHAT'`,
      [tenantId, mergeId, keepId]
    );
    // A member may already have renewal enabled on the kept identity. Preserve that live agreement
    // and close the duplicate before moving the rest, or the unique live-renewal rule would make the
    // whole CRM merge fail after every earlier customer-owned module has already been locked.
    await client.query(
      `UPDATE bms_board_game_pass_renewals source
          SET status = 'CANCELLED', cancelled_at = now(),
              cancel_reason = 'ยกเลิกสัญญาซ้ำระหว่างรวมข้อมูลลูกค้า',
              version = version + 1, updated_at = now()
        WHERE source.tenant_id = $1 AND source.customer_id = $2
          AND source.status IN ('ACTIVE','PAST_DUE','PAUSED')
          AND EXISTS (
            SELECT 1 FROM bms_board_game_pass_renewals destination
             WHERE destination.tenant_id = $1 AND destination.customer_id = $3
               AND destination.plan_code = source.plan_code
               AND destination.location_id IS NOT DISTINCT FROM source.location_id
               AND destination.status IN ('ACTIVE','PAST_DUE','PAUSED')
          )`,
      [tenantId, mergeId, keepId]
    );
    await client.query(
      `UPDATE bms_board_game_pass_renewals SET customer_id = $3, updated_at = now()
        WHERE tenant_id = $1 AND customer_id = $2`,
      [tenantId, mergeId, keepId]
    );
    // Retention has one row per customer+period. Move every non-conflicting
    // case. When both identities already have a case for the same period, keep
    // both immutable histories attached to their original rows: deleting one
    // would erase holdout/treatment evidence, while combining cohorts could
    // make a holdout contactable.
    await client.query(
      `UPDATE bms_retention_cases source
          SET customer_id = $3, updated_at = now()
        WHERE source.tenant_id = $1
          AND source.customer_id = $2
          AND NOT EXISTS (
            SELECT 1 FROM bms_retention_cases destination
             WHERE destination.tenant_id = $1
               AND destination.customer_id = $3
               AND destination.period_key = source.period_key
          )`,
      [tenantId, mergeId, keepId]
    );
    // The campaign message follows its case, or the purchases it led to stop being counted. A second
    // message in the same month stays with the merged record, which can no longer be contacted.
    await client.query(
      `UPDATE bms_retention_campaign_recipients source
          SET customer_id = $3, updated_at = now()
        WHERE source.tenant_id = $1 AND source.customer_id = $2
          AND (source.status = 'CANCELLED' OR NOT EXISTS (
            SELECT 1 FROM bms_retention_campaign_recipients destination
             WHERE destination.tenant_id = $1 AND destination.customer_id = $3
               AND destination.period_key = source.period_key AND destination.status <> 'CANCELLED'
          ))`,
      [tenantId, mergeId, keepId]
    );
    // Consent moves with the LINE chat that holds it, unless the kept customer already has a decision.
    // An opt-out on either record still wins through followup_opt_out below.
    await client.query(
      `UPDATE bms_retention_marketing_consents source
          SET customer_id = $3
        WHERE source.tenant_id = $1 AND source.customer_id = $2
          AND NOT EXISTS (
            SELECT 1 FROM bms_retention_marketing_consents destination
             WHERE destination.tenant_id = $1 AND destination.customer_id = $3
               AND destination.channel = source.channel
          )`,
      [tenantId, mergeId, keepId]
    );
    await client.query(
      `UPDATE bms_customer_coupon_wallet destination
          SET state = source.state,
              claimed_at = source.claimed_at,
              reserved_at = source.reserved_at,
              reserved_order_id = source.reserved_order_id,
              redeemed_at = source.redeemed_at,
              redeemed_order_id = source.redeemed_order_id,
              expired_at = source.expired_at,
              revoked_at = source.revoked_at,
              updated_at = GREATEST(destination.updated_at, source.updated_at)
         FROM bms_customer_coupon_wallet source
        WHERE source.tenant_id = $1
          AND source.customer_id = $2
          AND destination.tenant_id = $1
          AND destination.customer_id = $3
          AND destination.coupon_id = source.coupon_id
          AND (
            CASE source.state
              WHEN 'REDEEMED' THEN 60 WHEN 'RESERVED' THEN 50 WHEN 'REVOKED' THEN 40
              WHEN 'EXPIRED' THEN 30 WHEN 'CLAIMED' THEN 20 ELSE 10
            END
            >
            CASE destination.state
              WHEN 'REDEEMED' THEN 60 WHEN 'RESERVED' THEN 50 WHEN 'REVOKED' THEN 40
              WHEN 'EXPIRED' THEN 30 WHEN 'CLAIMED' THEN 20 ELSE 10
            END
            OR (source.state = destination.state AND source.updated_at > destination.updated_at)
          )`,
      [tenantId, mergeId, keepId]
    );
    await client.query(
      `DELETE FROM bms_customer_coupon_wallet source
        USING bms_customer_coupon_wallet destination
       WHERE source.tenant_id = $1
         AND source.customer_id = $2
         AND destination.tenant_id = $1
         AND destination.customer_id = $3
         AND destination.coupon_id = source.coupon_id`,
      [tenantId, mergeId, keepId]
    );
    await client.query(
      `UPDATE bms_customer_coupon_wallet SET customer_id = $3, updated_at = now()
        WHERE tenant_id = $1 AND customer_id = $2`,
      [tenantId, mergeId, keepId]
    );
    // Loyalty points follow the customer, not the row (7.96). Without this the
    // ledger stays attached to the row we are about to soft-delete, so the kept
    // customer silently loses every point they earned — and bms_loyalty_ledger
    // cascades on customer delete, so a later hard delete would erase the trail.
    await client.query(
      `UPDATE bms_loyalty_ledger SET customer_id = $3
        WHERE tenant_id = $1 AND customer_id = $2`,
      [tenantId, mergeId, keepId]
    );
    // Membership identity: keep the surviving record's number when it has one,
    // otherwise adopt the merged one so the customer keeps the card in their hand.
    // Either way the merged row releases its number — two rows must never hold
    // the same member_no, and a soft-deleted row holding one is a dead end.
    await client.query(
      `UPDATE bms_customers keep
          SET member_no = COALESCE(keep.member_no, merged.member_no),
              member_since = LEAST(
                COALESCE(keep.member_since, merged.member_since),
                COALESCE(merged.member_since, keep.member_since)
              ),
              tier_id = COALESCE(keep.tier_id, merged.tier_id),
              enrollment_channel = CASE
                WHEN keep.member_since IS NULL THEN merged.enrollment_channel
                WHEN merged.member_since IS NULL THEN keep.enrollment_channel
                WHEN merged.member_since < keep.member_since THEN merged.enrollment_channel
                ELSE keep.enrollment_channel
              END,
              enrolled_location_id = CASE
                WHEN keep.member_since IS NULL THEN merged.enrolled_location_id
                WHEN merged.member_since IS NULL THEN keep.enrolled_location_id
                WHEN merged.member_since < keep.member_since THEN merged.enrolled_location_id
                ELSE keep.enrolled_location_id
              END,
              enrolled_pos_device_id = CASE
                WHEN keep.member_since IS NULL THEN merged.enrolled_pos_device_id
                WHEN merged.member_since IS NULL THEN keep.enrolled_pos_device_id
                WHEN merged.member_since < keep.member_since THEN merged.enrolled_pos_device_id
                ELSE keep.enrolled_pos_device_id
              END,
              enrolled_shift_id = CASE
                WHEN keep.member_since IS NULL THEN merged.enrolled_shift_id
                WHEN merged.member_since IS NULL THEN keep.enrolled_shift_id
                WHEN merged.member_since < keep.member_since THEN merged.enrolled_shift_id
                ELSE keep.enrolled_shift_id
              END,
              enrolled_by = CASE
                WHEN keep.member_since IS NULL THEN merged.enrolled_by
                WHEN merged.member_since IS NULL THEN keep.enrolled_by
                WHEN merged.member_since < keep.member_since THEN merged.enrolled_by
                ELSE keep.enrolled_by
              END,
              updated_at = now()
         FROM bms_customers merged
        WHERE keep.tenant_id = $1 AND keep.id = $3
          AND merged.tenant_id = $1 AND merged.id = $2`,
      [tenantId, mergeId, keepId]
    );
    // points_balance is a cache of the ledger, so neither write below belongs in
    // revision history (same reason as syncPointsBalanceInTx).
    await client.query("SELECT set_config('app.skip_revision', '1', true)");
    try {
      await client.query(
        `UPDATE bms_customers SET member_no = NULL, points_balance = 0
          WHERE tenant_id = $1 AND id = $2`,
        [tenantId, mergeId]
      );
      await client.query(
        `UPDATE bms_customers c
            SET points_balance = COALESCE((
                  SELECT SUM(l.points) FROM bms_loyalty_ledger l
                   WHERE l.tenant_id = c.tenant_id AND l.customer_id = c.id
                ), 0)
          WHERE c.tenant_id = $1 AND c.id = $2`,
        [tenantId, keepId]
      );
    } finally {
      await client.query("SELECT set_config('app.skip_revision', '', true)");
    }

    // Any cached insight for either record is stale after histories are combined.
    await client.query(
      `DELETE FROM bms_customer_ai_summary
        WHERE tenant_id = $1 AND customer_id = ANY($2::uuid[])`,
      [tenantId, [keepId, mergeId]]
    );

    const mergedTags = Array.from(new Set([...(keep.tags || []), ...(merge.tags || [])]));
    await client.query(
      `UPDATE bms_customers SET
         phone = COALESCE(phone, $2),
         note = COALESCE(note, $3),
         tags = $4,
         email = COALESCE(email, $6),
         preferred_language = COALESCE(preferred_language, $7),
         timezone = COALESCE(timezone, $8),
         followup_opt_out = followup_opt_out OR $9,
         updated_at = now()
       WHERE tenant_id = $1 AND id = $5`,
      [
        tenantId,
        merge.phone,
        merge.note,
        mergedTags,
        keepId,
        merge.email,
        merge.preferred_language,
        merge.timezone,
        merge.followup_opt_out,
      ]
    );
    await client.query(
      `UPDATE bms_customers SET deleted_at = now(), updated_at = now()
        WHERE tenant_id = $1 AND id = $2`,
      [tenantId, mergeId]
    );

    await client.query(
      `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
       VALUES ($1, $2, 'customer.merge', $3, $4::jsonb)`,
      [tenantId, verified.actorId, keepId, JSON.stringify(customerMergeAuditMeta(mergeId, verified, snapshot))]
    );
    await client.query("COMMIT");
    return true;
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch {}
    if ((err as { code?: string })?.code === "40001" || (err as { code?: string })?.code === "40P01") {
      throw new Error("ข้อมูลเปลี่ยนระหว่างรวม กรุณาโหลดผลกระทบใหม่และยืนยันอีกครั้ง / Refresh the merge preview and confirm again");
    }
    throw err;
  } finally {
    client.release();
  }
}

export type UpsertCustomerInput = {
  id?: string | null;
  name: string;
  phone?: string | null;
  note?: string | null;
  tags?: string[] | null;
};

async function auditCustomerWrite(
  client: PoolClient, tenantId: string, actorId: string, action: string, target: string,
): Promise<void> {
  if (!actorId) throw new Error("FORBIDDEN");
  await client.query(
    `INSERT INTO bms_audit_log(tenant_id,actor,action,target,meta)
     VALUES($1,$2,$3,$4,'{}'::jsonb)`,
    [tenantId, actorId, action, target],
  );
}

export async function upsertCustomer(tenantId: string, input: UpsertCustomerInput, actorId: string) {
  const name = input.name.trim();
  if (!name) throw new Error("ชื่อลูกค้าห้ามว่าง");
  const phone = input.phone === undefined ? undefined : input.phone?.trim() || null;
  const note = input.note === undefined ? undefined : input.note?.trim() || null;
  const tags = input.tags === undefined ? undefined : (input.tags ?? []).map((t) => t.trim()).filter(Boolean);

  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId, { editorId: actorId });
    if (input.id) {
      const res = await client.query(
      `UPDATE bms_customers SET name=$3,
          phone=CASE WHEN $4::boolean THEN $5 ELSE phone END,
          note=CASE WHEN $6::boolean THEN $7 ELSE note END,
          tags=CASE WHEN $8::boolean THEN $9 ELSE tags END,
          updated_at=now()
        WHERE tenant_id=$1 AND id=$2 AND deleted_at IS NULL
        RETURNING id, name, phone, note, tags, created_at`,
      [tenantId, input.id, name, phone !== undefined, phone ?? null,
        note !== undefined, note ?? null, tags !== undefined, tags ?? null]
      );
      if (res.rowCount === 0) throw new Error("ไม่พบลูกค้า");
      await auditCustomerWrite(client, tenantId, actorId, "customer.update", input.id);
      await client.query("COMMIT");
      return res.rows[0];
    }
    const res = await client.query(
      `INSERT INTO bms_customers (tenant_id, name, phone, note, tags)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, name, phone, note, tags, created_at`,
      [tenantId, name, phone ?? null, note ?? null, tags ?? []]
    );
    await auditCustomerWrite(client, tenantId, actorId, "customer.create", res.rows[0].id);
    await client.query("COMMIT");
    return res.rows[0];
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

export async function setCustomerTags(tenantId: string, id: string, tags: string[], actorId: string) {
  const clean = (tags ?? []).map((t) => t.trim()).filter(Boolean);
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId, { editorId: actorId });
    const res = await client.query(
      `UPDATE bms_customers SET tags=$3, updated_at=now()
        WHERE tenant_id=$1 AND id=$2 AND deleted_at IS NULL RETURNING id`,
      [tenantId, id, clean]
    );
    if (res.rowCount) await auditCustomerWrite(client, tenantId, actorId, "customer.tags", id);
    await client.query("COMMIT");
    return (res.rowCount ?? 0) > 0;
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

type CustomerAddressCodes = ThaiAddressCodes;

async function validateAddressCodes(client: PoolClient, codes: CustomerAddressCodes) {
  return resolveThaiAddressCodesInTx(client, codes);
}

export async function addCustomerAddress(
  tenantId: string, customerId: string, label: string | null, address: string, isDefault: boolean,
  actorId: string, codes: CustomerAddressCodes = {},
) {
  const addr = address.trim();
  if (!addr) throw new Error("ที่อยู่ห้ามว่าง");
  const client=await getClient();
  try { await beginTenantTx(client,tenantId,{ editorId: actorId }); const normalized=await validateAddressCodes(client,codes);
    if(isDefault) {
      await client.query(`SELECT id FROM bms_customers WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [tenantId, customerId]);
      await client.query(`UPDATE bms_customer_addresses SET is_default=false WHERE tenant_id=$1 AND customer_id=$2`,[tenantId,customerId]);
    }
    const res=await client.query(`INSERT INTO bms_customer_addresses
      (tenant_id,customer_id,label,address,is_default,province,district,subdistrict,postcode,province_code,district_code,subdistrict_code)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
      RETURNING id,label,address,is_default,province,district,subdistrict,postcode,province_code,district_code,subdistrict_code`,
      [tenantId,customerId,label?.trim()||null,addr,isDefault,normalized?.province??null,normalized?.district??null,
        normalized?.subdistrict??null,normalized?.postcode??codes.postcode??null,normalized?.provinceCode??null,
        normalized?.districtCode??null,normalized?.subdistrictCode??null]);
    await auditCustomerWrite(client, tenantId, actorId, "customer.address.add", String(res.rows[0].id));
    await client.query("COMMIT");return res.rows[0];
  } catch(error){await client.query("ROLLBACK");throw error;} finally{client.release();}
}

export async function updateCustomerAddress(
  tenantId: string, addressId: string, label: string | null, address: string,
  actorId: string, codes: CustomerAddressCodes = {},
) {
  const addr = address.trim();
  if (!addr) throw new Error("ที่อยู่ห้ามว่าง");
  const client=await getClient();
  try { await beginTenantTx(client,tenantId,{ editorId: actorId }); const normalized=await validateAddressCodes(client,codes);
    const hasStructuredInput = ["provinceCode", "districtCode", "subdistrictCode"]
      .some(key => Object.prototype.hasOwnProperty.call(codes, key));
    const hasPostcode = Object.prototype.hasOwnProperty.call(codes, "postcode");
    const res=await client.query(`UPDATE bms_customer_addresses SET label=$3,address=$4,
      province=CASE WHEN $12 THEN $5 ELSE province END,
      district=CASE WHEN $12 THEN $6 ELSE district END,
      subdistrict=CASE WHEN $12 THEN $7 ELSE subdistrict END,
      postcode=CASE WHEN $12 OR $13 THEN $8 ELSE postcode END,
      province_code=CASE WHEN $12 THEN $9 ELSE province_code END,
      district_code=CASE WHEN $12 THEN $10 ELSE district_code END,
      subdistrict_code=CASE WHEN $12 THEN $11 ELSE subdistrict_code END
      WHERE tenant_id=$1 AND id=$2 RETURNING id,label,address,is_default,province,postcode,province_code,district_code,subdistrict_code`,
      [tenantId,addressId,label?.trim()||null,addr,normalized?.province??null,normalized?.district??null,
        normalized?.subdistrict??null,(normalized?.postcode??codes.postcode?.trim())||null,normalized?.provinceCode??null,
        normalized?.districtCode??null,normalized?.subdistrictCode??null,hasStructuredInput,hasPostcode]);
    if(!res.rowCount)throw new Error("ไม่พบที่อยู่");
    await auditCustomerWrite(client, tenantId, actorId, "customer.address.update", addressId);
    await client.query("COMMIT");return res.rows[0];
  }catch(error){await client.query("ROLLBACK");throw error;}finally{client.release();}
}

/** Clear the old default and select the new one in one tenant transaction. */
export async function setDefaultCustomerAddress(tenantId: string, addressId: string, actorId: string) {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId, { editorId: actorId });
    const target = await client.query<{ customer_id: string }>(
      `SELECT customer_id FROM bms_customer_addresses WHERE tenant_id=$1 AND id=$2`,
      [tenantId, addressId]
    );
    if (target.rowCount === 0) throw new Error("ไม่พบที่อยู่");
    const customerId = target.rows[0].customer_id;
    await client.query(`SELECT id FROM bms_customers WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [tenantId, customerId]);
    const lockedTarget = await client.query<{ customer_id: string }>(
      `SELECT customer_id FROM bms_customer_addresses WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,
      [tenantId, addressId]
    );
    if (lockedTarget.rows[0]?.customer_id !== customerId) throw new Error("ไม่พบที่อยู่");
    await client.query(
      `UPDATE bms_customer_addresses SET is_default=false WHERE tenant_id=$1 AND customer_id=$2`,
      [tenantId, customerId]
    );
    const res = await client.query(
      `UPDATE bms_customer_addresses SET is_default=true
        WHERE tenant_id=$1 AND id=$2 AND customer_id=$3
        RETURNING id, label, address, is_default`,
      [tenantId, addressId, customerId]
    );
    if (!res.rowCount) throw new Error("ไม่พบที่อยู่");
    await auditCustomerWrite(client, tenantId, actorId, "customer.address.default", addressId);
    await client.query("COMMIT");
    return res.rows[0];
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

export async function deleteCustomerAddress(tenantId: string, addressId: string, actorId: string) {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId, { editorId: actorId });
    const res = await client.query(
      `DELETE FROM bms_customer_addresses WHERE tenant_id=$1 AND id=$2 RETURNING id`,
      [tenantId, addressId]
    );
    if (res.rowCount) await auditCustomerWrite(client, tenantId, actorId, "customer.address.delete", addressId);
    await client.query("COMMIT");
    return (res.rowCount ?? 0) > 0;
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

/**
 * ลบลูกค้า (soft delete)
 *
 * สมาชิกที่ยังมีแต้มใช้ได้ค้างอยู่ลบไม่ได้ (7.96) — แต้มค้างเป็นภาระผูกพันของร้าน
 * ที่รายงานทางบัญชีนับอยู่ ถ้าลบเงียบ ๆ ลูกค้ากลับมาแล้วแต้มหาย ร้านตอบไม่ได้ว่า
 * หายตอนไหน (ledger ยังอยู่แต่หน้าค้นสมาชิกกรอง deleted_at ออกไปแล้ว)
 * ถ้าจะลบจริงต้องปรับแต้มเป็น 0 ด้วยเหตุผลก่อน ผ่าน /admin/loyalty
 * ยอดติดลบไม่กัน — นั่นคือหนี้ของลูกค้า ไม่ใช่ของร้าน
 */
export async function deleteCustomer(tenantId: string, id: string, actorId: string) {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId, { editorId: actorId, serializable: true });
    const customer = await client.query(
      `SELECT id FROM bms_customers WHERE tenant_id=$1 AND id=$2 AND deleted_at IS NULL FOR UPDATE`,
      [tenantId, id]
    );
    if (!customer.rowCount) {
      await client.query("COMMIT");
      return false;
    }
    const points = await client.query<{ usable: string }>(
      `SELECT COALESCE(SUM(l.points - l.consumed_points), 0) AS usable
         FROM bms_loyalty_ledger l
         JOIN bms_customers c ON c.tenant_id = l.tenant_id AND c.id = l.customer_id
        WHERE l.tenant_id = $1 AND l.customer_id = $2
          AND c.member_no IS NOT NULL
          AND l.points > 0 AND (l.expires_at IS NULL OR l.expires_at > now())`,
      [tenantId, id]
    );
    const usable = Number(points.rows[0]?.usable ?? 0);
    if (usable > 0) {
      throw new Error(
        `ลบไม่ได้: สมาชิกคนนี้มีแต้มใช้ได้ค้างอยู่ ${usable} แต้ม — ปรับแต้มเป็น 0 พร้อมระบุเหตุผลที่หน้าสมาชิกก่อน`
      );
    }
    const res = await client.query(
      `UPDATE bms_customers SET deleted_at=now(), updated_at=now()
        WHERE tenant_id=$1 AND id=$2 AND deleted_at IS NULL RETURNING id`,
      [tenantId, id]
    );
    if (res.rowCount) await auditCustomerWrite(client, tenantId, actorId, "customer.delete", id);
    await client.query("COMMIT");
    return (res.rowCount ?? 0) > 0;
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally {
    client.release();
  }
}
