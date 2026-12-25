import { listOwnPosts, lockCommunityPosts } from "@/lib/bms/communityPosts";
import crypto, { randomUUID }  from "crypto";
import { isoTimestampValue } from "./timestampFields";
import { GraphQLError } from "graphql/error";
import bcrypt from 'bcryptjs';
import { getClient, query, runInTransaction } from "@/lib/db";
import { publishRealtimeHint } from "@/lib/pubsub";
import * as jwt from "jsonwebtoken";
import { cookies } from "next/headers";
import path from "path";
import GraphQLJSON from "graphql-type-json";

import { USER_COOKIE, jwtSecret } from "@/lib/auth/token";
import { secureSessionCookie } from "@/lib/auth/sessionCookie";
import {
  normalizeEmail,
  normalizeUsername,
  validateEmail,
  validateNewPassword,
  validateUsername,
} from "@/lib/auth/identity";
import { issueAdminSession } from "@/lib/auth/adminSession";
import {
  buildPasswordResetUrl,
  createResetToken,
  invalidateResetToken,
  RESET_TOKEN_TTL_MIN,
  sendPasswordResetEmail,
} from "@/lib/passwordReset";
import { buildFileUrlById, deleteStoredFile, persistUploadStream, type StoredFileRow } from "@/lib/storage";
import { requireAuth, sha256Hex, generateRawToken } from "@/lib/auth"
import { getTenantName } from "@/lib/bms/platform";
import { addLog } from "@/lib/log/log.server";
import { sanitizeLogText, sanitizeLogValue } from "@/lib/log/sanitize";
import { v4 as uuidv4 } from 'uuid';

import { verifySocialIdentity, type VerifiedSocialIdentity } from "@/lib/auth/social";
import { socialLinkDecision } from "@/lib/auth/socialAccountPolicy";
import { enforceAuthRateLimit } from "@/lib/auth/rateLimit";
// import { signUserToken } from "@/lib/auth/jwt";

import { GraphQLUpload } from "graphql-upload-nextjs";
import { createNotification } from '@/lib/notifications/service'; 

import { getLatestEmailTemplate, renderEmailTemplate } from "@/lib/emailTemplates";
import { sendEmail } from "@/lib/mailer";
import { supportEmail } from "@/lib/supportEmail";

import {
  deactivateDevicePushToken,
  listActiveFcmTokens,
  upsertDevicePushToken,
} from "@/lib/push/deviceTokens";
import { sendFcmChatPush } from "@/lib/push/fcm";

import { phoneResolvers } from "@/graphql/phoneBlock";
import { contactSpamResolvers } from "@/graphql/contactSpam";
import { bmsOrdersResolvers } from "@/graphql/bmsOrders";
import { bmsProductsResolvers } from "@/graphql/bmsProducts";
import { bmsCustomersResolvers } from "@/graphql/bmsCustomers";
import { bmsDashboardResolvers } from "@/graphql/bmsDashboard";
import { bmsChannelsResolvers } from "@/graphql/bmsChannels";
import { bmsAiConfigResolvers } from "@/graphql/bmsAiConfig";
import { bmsSqlConsoleResolvers } from "@/graphql/bmsSqlConsole";
import { bmsSaasResolvers } from "@/graphql/bmsSaas";
import { bmsPurchaseResolvers } from "@/graphql/bmsPurchase";
import { bmsBranchRequisitionsResolvers } from "./bmsBranchRequisitions";
import { bmsPaymentsResolvers } from "@/graphql/bmsPayments";
import { bmsShippingResolvers } from "@/graphql/bmsShipping";
import { bmsInboxResolvers } from "@/graphql/bmsInbox";
import { bmsReportsResolvers } from "@/graphql/bmsReports";
import { bmsSalesEvidenceResolvers } from "@/graphql/bmsSalesEvidence";
import { bmsOperatingCostResolvers } from "@/graphql/bmsOperatingCosts";
import { bmsCostAllocationResolvers } from "@/graphql/bmsCostAllocations";
import { bmsRestaurantCostingResolvers } from "@/graphql/bmsRestaurantCosting";
import { bmsNetProfitResolvers } from "@/graphql/bmsNetProfit";
import { bmsRestaurantPricePlanResolvers } from "@/graphql/bmsRestaurantPricePlans";
import { bmsRestaurantMenuPlanResolvers } from "@/graphql/bmsRestaurantMenuPlans";
import { bmsRestaurantLaunchPlanResolvers } from "@/graphql/bmsRestaurantLaunchPlans";
import { bmsBuffetResolvers } from "@/graphql/bmsBuffet";
import { bmsPayrollResolvers } from "@/graphql/bmsPayroll";
import { bmsReportEngineResolvers } from "@/graphql/bmsReportEngine";
import { bmsCustomer360Resolvers } from "@/graphql/bmsCustomer360";
import { bmsAssistantResolvers } from "@/graphql/bmsAssistant";
import { bmsAiRequestHistoryResolvers } from "@/graphql/bmsAiRequestHistory";
import { bmsStoreProfileResolvers } from "@/graphql/bmsStoreProfile";
import { bmsStockCapabilityResolvers } from "@/graphql/bmsStockCapabilities";
import { bmsRevisionsResolvers } from "@/graphql/bmsRevisions";
import { bmsCouponsResolvers } from "@/graphql/bmsCoupons";
import { bmsProductPriceTiersResolvers } from "@/graphql/bmsProductPriceTiers";
import { bmsProductPromotionsResolvers } from "@/graphql/bmsProductPromotions";
import { bmsTaxReportsResolvers } from "@/graphql/bmsTaxReports";
import { bmsExpenseDocumentsResolvers } from "@/graphql/bmsExpenseDocuments";
import { bmsBankReconciliationResolvers } from "@/graphql/bmsBankReconciliation";
import { bmsMembershipResolvers } from "@/graphql/bmsMembership";
import { bmsPosResolvers } from "@/graphql/bmsPos";
import { bmsPosDeviceResolvers } from "@/graphql/bmsPosDevice";
import { bmsMobileOperationsResolvers } from "@/graphql/bmsMobileOperations";
import { bmsRestaurantFloorAdminResolvers } from "@/graphql/bmsRestaurantFloorAdmin";
import { bmsArResolvers } from "@/graphql/bmsAr";
import { bmsAiQualityResolvers } from "@/graphql/bmsAiQuality";
import { bmsReportScheduleResolvers } from "@/graphql/bmsReportSchedule";
import { bmsBoardGameAnalyticsResolvers } from "@/graphql/bmsBoardGameAnalytics";
import { bmsFollowupsResolvers } from "@/graphql/bmsFollowups";
import { bmsRetentionCampaignResolvers } from "@/graphql/bmsRetentionCampaigns";
import { bmsPharmacyResolvers } from "@/graphql/bmsPharmacy";
import { bmsMailLogResolvers } from "@/graphql/bmsMailLog";
import { bmsRestockSubscriptionsResolvers } from "@/graphql/bmsRestockSubscriptions";
import { bmsMasterDataResolvers } from "@/graphql/bmsMasterData";
import { getTenantId } from "@/lib/bms/tenant";
import { isPlatformAdmin } from "@/lib/bms/platform";
import { enforceUserQuota } from "@/lib/bms/plans";
import { reassignStaffConversations } from "@/lib/bms/inbox";
import { requirePermission } from "@/lib/bms/permissions";
import { audit } from "@/lib/bms/audit";
import { insertSecurityEventInTx, recordSecurityEvent, recordSecurityEventBestEffort } from "@/lib/bms/securityEvents";
import { assertSocialAuthAvailable } from "@/lib/bms/socialAuthSettings";
import {
  assertNoActiveStaffAssignments,
  assertAdministratorRemains,
  auditUserChangeInTx,
  canReadStaffContact,
  explainUserDeleteFailure,
  requireManageableTarget,
  requireManageableTargets,
  resolveAssignableRole,
  type UserAdminGate,
} from "@/lib/bms/userAdmin";

import { logAsync } from "@/lib/logger";
import { errorEvidenceLabel, errorEvidenceTrail, safeErrorEvidence } from "@/lib/log/errorEvidence";
import { isExpectedGraphqlError } from "./expectedErrorCodes";

// =============================================================
// Authz helpers — จัดการผู้ใช้/สิทธิ์ ใน BMS POS+ admin
// platform admin เห็น/แก้ได้ทุกร้านเมื่ออยู่มุมแพลตฟอร์ม
// แต่ถ้ากำลัง drill-down/acting tenant ต้องทำตัวเป็น tenant-scoped เพื่อไม่หลุดร้านที่กำลังดู
// =============================================================
async function requireUserAdmin(
  ctx: any,
  perm: "user.view" | "user.manage" = "user.manage"
): Promise<UserAdminGate> {
  const auth = requireAuth(ctx);
  if (auth.scope !== "admin") {
    throw new GraphQLError("Admin only", { extensions: { code: "FORBIDDEN", http: { status: 403 } } });
  }
  const actingTenant = !!ctx?.admin?.__actingTenantId;
  const platform = (await isPlatformAdmin(ctx)) && !actingTenant;
  const actorRole = String(ctx?.admin?.role ?? "");
  const isSuper = actorRole === "Administrator";
  // ทางที่สาม (ใหม่): role ที่ได้รับสิทธิ์ `user.*` ในร้านนี้ — seed ให้ Manager ที่ 7.78
  // ยัง short-circuit platform/super ไว้ก่อน เพื่อไม่ต้อง query สิทธิ์ในเคสปกติ และให้
  // Administrator ยังทำงานได้แม้ bms_role_permissions ว่าง/ยังไม่ได้ apply migration
  //
  // ⚠️ ผ่านด่านนี้แล้ว **ยังไม่พอ** — การแตะแถวใครและ assign role อะไรได้ ถูกคุมอีกชั้น
  // ด้วย rank guard ใน `lib/bms/userAdmin.ts` (requireManageableTarget/resolveAssignableRole)
  if (!platform && !isSuper) {
    await requirePermission(ctx, perm);
  }
  return {
    platform,
    tenantId: getTenantId(ctx),
    actorId: String(auth.author_id),
    actorRole,
    isSuper,
  };
}

async function canModerateCommunityPosts(ctx: any) {
  return ctx.scope === "admin" && !ctx.admin?.__actingTenantId && await isPlatformAdmin(ctx);
}

/** gate เฉพาะ platform admin (เช่น จัดการ role กลางทั้งระบบ) */
async function requirePlatformOnly(ctx: any): Promise<void> {
  const auth = requireAuth(ctx);
  if (auth.scope !== "admin" || !(await isPlatformAdmin(ctx))) {
    throw new GraphQLError("เฉพาะแอดมินแพลตฟอร์มเท่านั้น", {
      extensions: { code: "FORBIDDEN", http: { status: 403 } },
    });
  }
}

import { normalizeAccountNo } from "@/lib/phone";
import {
  topicMyBankBlockStatusChanged,
  type MyBankBlockStatusChangedPayload,
} from "../../../packages/graphql-core/src/blockSync";

import {
  topicMyBookmarkStatusChanged,
  type MyBookmarkStatusChangedPayload,
} from "../../../packages/graphql-core/src/bookmarkSync";

export const COMMENT_ADDED = 'COMMENT_ADDED';
export const COMMENT_UPDATED = 'COMMENT_UPDATED';
export const COMMENT_DELETED = 'COMMENT_DELETED';
export const NOTI_CREATED   = 'NOTI_CREATED';

export const INCOMING_MESSAGE  = 'INCOMING_MESSAGE';

const isDev = process.env.NODE_ENV !== "production";

type GraphQLUploadFile = {
  filename?: string | null;
  fileName?: string | null;
  mimetype?: string | null;
  mimeType?: string | null;
  fileSize?: number | null;
  encoding?: string | null;
  createReadStream: () => NodeJS.ReadableStream;
};

const SAFE_IMAGE_UPLOAD_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/bmp",
  "image/tiff",
  "image/heic",
  "image/heif",
] as const;

const SAFE_AUDIO_UPLOAD_MIME_TYPES = [
  "audio/webm",
  "audio/ogg",
  "audio/mpeg",
  "audio/wav",
  "audio/mp4",
  "audio/aac",
] as const;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// setInterval(() => {
//   const now = new Date().toISOString();

//   console.log("[appResolvers.ts][TIME_TICK]");
//   pubsub.publish("TIME_TICK", { time: now });

// }, 50000);

const TOKEN_TTL_DAYS = 7;
const DUMMY_PASSWORD_HASH = "$2b$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2uheWG/igi.";
const topicChat = (chat_id: string) => `MSG_CHAT_${chat_id}`;
const topicUser = (user_id: string) => `MSG_USER_${user_id}`;
type Iso = string;

function normalizeStr(input: string): string {
  return input
    .toLowerCase()              // เป็นตัวเล็ก
    .normalize("NFD")           // แยก accent (รองรับไทย/ภาษายุโรป)
    .replace(/[\u0300-\u036f]/g, "") // ลบ accent
    .replace(/[^a-z0-9]+/g, "_") // อะไรที่ไม่ใช่ a-z 0-9 → _
    .replace(/_+/g, "_")         // แทน _ ซ้อนหลายตัวด้วย _
    .replace(/^_+|_+$/g, "");    // ตัด _ หน้า/หลัง
}

async function passwordMatches(password: string, user: any): Promise<boolean> {
  const valid = await bcrypt.compare(password, user?.password_hash || DUMMY_PASSWORD_HASH);
  return !!user?.password_hash && valid;
}

async function recordDeniedLogin(source: string, user?: any, reasonCode = "BAD_CREDENTIALS") {
  await recordSecurityEventBestEffort({
    tenantId: user?.tenant_id ?? null,
    actorUserId: user?.id ? String(user.id) : null,
    event: "auth.login_denied", outcome: "DENIED", source, reasonCode,
  });
}

async function findAndLinkSocialUser(identity: VerifiedSocialIdentity, email: string) {
  const found = await query<any>(
    `SELECT u.*, t.active AS tenant_active
       FROM users u
       LEFT JOIN bms_tenants t ON t.id = u.tenant_id
      WHERE (lower(COALESCE(u.provider, '')) = $1 AND u.provider_id = $2)
         OR lower(btrim(u.email)) = $3
      ORDER BY CASE
        WHEN lower(COALESCE(u.provider, '')) = $1 AND u.provider_id = $2 THEN 0
        ELSE 1
      END
      LIMIT 1`,
    [identity.provider, identity.provider_id, email],
  );
  const user = found.rows[0];
  if (!user) return null;

  const decision = socialLinkDecision(user, identity);
  if (decision === "CONFLICT") throw new Error("Invalid credentials");
  if (decision === "MATCHED") return user;

  let linked;
  try {
    linked = await query<any>(
      `UPDATE users
          SET provider = $2, provider_id = $3, avatar = COALESCE(avatar, $4), updated_at = now()
        WHERE id = $1
          AND provider_id IS NULL
          AND lower(COALESCE(provider, 'password')) IN ('password', $2)
        RETURNING *`,
      [user.id, identity.provider, identity.provider_id, identity.picture || null],
    );
  } catch (error: any) {
    if (error?.code === "23505") throw new Error("Invalid credentials");
    throw error;
  }
  if (!linked.rows[0]) throw new Error("Invalid credentials");
  return { ...linked.rows[0], tenant_active: user.tenant_active };
}

async function getUserById(id: string) {
  const { rows } = await query(
    `SELECT * FROM users WHERE id = $1 LIMIT 1`,
    [id]
  );
  return rows[0] || null;
}

function buildLike(term: string) {
  // escape % และ _ กัน LIKE แตก
  return `%${term.replace(/[%_]/g, (m) => "\\" + m)}%`;
}

// ป้องกัน tsquery ระเบิดถ้ามี symbol แปลก
function buildTsQuery(term: string) {
  // ถ้าอยากโหดกว่านี้ แยกเป็น token & join ด้วย AND ก็ได้
  return term
    .trim()
    .replace(/[':]/g, " ") // เอา symbol ที่ tsquery ไม่ชอบออก
    .replace(/\s+/g, " ");
}

// helper
function maskAccount(account: any) {
  if (!account) return "";
  return account.replace(/.(?=.{4})/g, "x");
}

function calcRisk(reportCount: number): number {
  if (reportCount >= 20) return 90;
  if (reportCount >= 10) return 60;
  if (reportCount >= 5)  return 40;
  return 10;
}

// ค่า default ต้องตรงกับ `lib/bms/orderNotify.ts` และ `lib/passwordReset.ts` (แบรนด์เดียวกันทั้งระบบ)
function baseData(locale: string) {
  return {
    app_name: process.env.NEXT_PUBLIC_WEB_NAME ?? "BMS POS+",
    year: new Date().getFullYear(),
    support_url: process.env.NEXT_PUBLIC_SUPPORT_URL ?? "https://bms.jachoei.com/support",
    locale,
  };
}

function escapeHtml(s: string) {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function mapSupportComment(row: any) {
  return {
    id: String(row.id),
    authorId: row.author_id ? String(row.author_id) : null,
    authorEmail: row.author_email,
    fromStatus: row.from_status,
    toStatus: row.to_status,
    body: row.body,
    createdAt: toIsoOrNull(row.created_at) || new Date(0).toISOString(),
  };
}

function mapSupportTicket(row: any, comments: any[] = []) {
  return {
    id: String(row.id),
    ticketId: row.ticket_id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    topic: row.topic,
    subject: row.subject,
    message: row.message,
    ref: row.ref,
    pageUrl: row.page_url,
    userAgent: row.user_agent,
    ip: row.ip,
    status: row.status,
    createdAt: toIsoOrNull(row.created_at) || new Date(0).toISOString(),
    updatedAt: toIsoOrNull(row.updated_at),
    closedAt: toIsoOrNull(row.closed_at),
    diagnosticBundleId: row.diagnostic_bundle_id ? String(row.diagnostic_bundle_id) : null,
    comments: comments.map(mapSupportComment),
  };
}

function normalizeTel(raw: string) {
  const s = String(raw || "").trim();
  if (!s) return "";
  const digits = s.replace(/[^\d]/g, "");
  if (!digits) return "";
  if (digits.startsWith("0") && digits.length === 10) return "66" + digits.slice(1);
  // Canonical: digits only (no leading '+')
  return digits;
}

function normalizePhone(raw: string) {
  const s = String(raw || "").trim();
  const digits = s.replace(/[^\d]/g, "");
  if (!digits) return "";
  if (digits.startsWith("0") && digits.length === 10) return "66" + digits.slice(1);
  // Canonical: digits only (no leading '+')
  return digits;
}

function toIsoOrNull(v: any) {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toISOString();
}

function uuidArrayToStringArray(v: any): string[] {
  if (!v) return [];
  if (Array.isArray(v)) return v.map((x) => String(x));
  return [];
}

function toIso(v: any, fallback?: any) {
  const d1 = v ? new Date(v) : null;
  if (d1 && !Number.isNaN(d1.getTime())) return d1.toISOString();

  const d2 = fallback ? new Date(fallback) : null;
  if (d2 && !Number.isNaN(d2.getTime())) return d2.toISOString();

  return new Date().toISOString();
}

function shapeScamBankAccount(row: any) {
  // DB summary มี: bank_name, account_no, account_norm, report_count, last_report_at, risk_level, updated_at
  return {
    bank_name: String(row?.bank_name || "UNKNOWN"),
    account: String(row?.account_norm || row?.account_no || ""),
    report_count: Number(row?.report_count || 0),
    last_report_at: row?.last_report_at ? new Date(row.last_report_at).toISOString() : null,
    risk_level: Number(row?.risk_level || 0),
    updated_at: row?.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString(),
    is_deleted: false,
    post_ids: [],
    ctx: null,
    tags: [],
  };
}

function normalizeBankAccount(raw: string) {
  const s = String(raw || "").trim();
  if (!s) return "";
  return s.replace(/[^\d]/g, "");
}

type RelatedPostsSort = "LATEST" | "HIGHEST_RISK" | "MOST_REPORTED";

function normalizeRelatedPostsSort(value: any): RelatedPostsSort {
  const next = String(value || "LATEST").toUpperCase();
  if (next === "HIGHEST_RISK" || next === "MOST_REPORTED") return next;
  return "LATEST";
}

function buildRelatedPostsOrder(sort: RelatedPostsSort) {
  if (sort === "HIGHEST_RISK") {
    return "metrics.max_risk DESC, metrics.total_reports DESC, p.created_at DESC";
  }
  if (sort === "MOST_REPORTED") {
    return "metrics.total_reports DESC, metrics.max_risk DESC, p.created_at DESC";
  }
  return "p.created_at DESC";
}

async function getBankPostMeta(bankCode: string, accountNo: string) {
  const bankName = String(bankCode || "").trim() || "UNKNOWN";
  const accountNorm = normalizeBankAccount(accountNo);
  if (!accountNorm) {
    return { post_ids: [] as string[], post_count: 0, latest_post_id: null as string | null };
  }

  const res = await query(
    `
    SELECT linked.post_id::text AS post_id
    FROM (
      SELECT sa.post_id, MAX(p.created_at) AS created_at
      FROM post_seller_accounts sa
      JOIN posts p ON p.id = sa.post_id
      WHERE sa.bank_name = $1
        AND regexp_replace(COALESCE(sa.seller_account, ''), '[^0-9]', '', 'g') = $2
        AND p.status = 'public'
      GROUP BY sa.post_id
    ) linked
    ORDER BY linked.created_at DESC
    `,
    [bankName, accountNorm]
  );

  const postIds = (res.rows || []).map((row: any) => String(row.post_id)).filter(Boolean);
  return {
    post_ids: postIds,
    post_count: postIds.length,
    latest_post_id: postIds[0] ?? null,
  };
}

async function listRelatedPostIdsByBank(bankCode: string, accountNo: string, sortValue: any) {
  const bankName = String(bankCode || "").trim() || "UNKNOWN";
  const accountNorm = normalizeBankAccount(accountNo);
  if (!accountNorm) return [];

  const sort = normalizeRelatedPostsSort(sortValue);
  const orderBy = buildRelatedPostsOrder(sort);
  const res = await query(
    `
    SELECT p.id::text AS id
    FROM posts p
    JOIN post_seller_accounts matched_bank
      ON matched_bank.post_id = p.id
     AND matched_bank.bank_name = $1
     AND regexp_replace(COALESCE(matched_bank.seller_account, ''), '[^0-9]', '', 'g') = $2
    LEFT JOIN LATERAL (
      SELECT
        GREATEST(
          COALESCE((
            SELECT MAX(sp.risk_level)
            FROM post_tel_numbers t2
            JOIN scam_phones_summary sp ON sp.phone = t2.tel
            WHERE t2.post_id = p.id
          ), 0),
          COALESCE((
            SELECT MAX(sb.risk_level)
            FROM post_seller_accounts sa2
            JOIN scam_bank_accounts_summary sb
              ON sb.bank_name = sa2.bank_name
             AND sb.account_norm = regexp_replace(COALESCE(sa2.seller_account, ''), '[^0-9]', '', 'g')
            WHERE sa2.post_id = p.id
          ), 0)
        )::int AS max_risk,
        (
          COALESCE((
            SELECT SUM(sp.report_count)
            FROM post_tel_numbers t2
            JOIN scam_phones_summary sp ON sp.phone = t2.tel
            WHERE t2.post_id = p.id
          ), 0)
          +
          COALESCE((
            SELECT SUM(sb.report_count)
            FROM post_seller_accounts sa2
            JOIN scam_bank_accounts_summary sb
              ON sb.bank_name = sa2.bank_name
             AND sb.account_norm = regexp_replace(COALESCE(sa2.seller_account, ''), '[^0-9]', '', 'g')
            WHERE sa2.post_id = p.id
          ), 0)
        )::int AS total_reports
    ) metrics ON true
    WHERE p.status = 'public'
    GROUP BY p.id, p.created_at, metrics.max_risk, metrics.total_reports
    ORDER BY ${orderBy}
    `,
    [bankName, accountNorm]
  );

  return (res.rows || []).map((row: any) => String(row.id)).filter(Boolean);
}

function serializeError(err: unknown, ctx: unknown): Record<string, unknown> {
  // A till's error text can quote a PIN, a cart or a payment. metricsPlugin keeps the same evidence.
  if (isRecord(ctx) && ctx.scope === "pos") {
    const evidence = safeErrorEvidence(err);
    return { name: errorEvidenceLabel(evidence), trail: errorEvidenceTrail(evidence) };
  }
  if (err instanceof Error) {
    return { name: err.name, message: err.message };
  }
  try {
    return { message: JSON.stringify(err) };
  } catch {
    return { message: String(err) };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function buildResolverMeta(kind: "Query" | "Mutation", name: string, args: unknown, ctx: unknown) {
  const ctxRec = isRecord(ctx) ? ctx : undefined;
  const ctxUser = ctxRec && isRecord(ctxRec.user) ? (ctxRec.user as Record<string, unknown>) : undefined;
  const user_id = (ctxUser?.id ?? ctxRec?.author_id ?? null) as unknown;

  const argsRec = isRecord(args) ? args : undefined;
  const meta: Record<string, unknown> = {
    resolver: `${kind}.${name}`,
    user_id,
    argumentKeys: argsRec ? Object.keys(argsRec).slice(0, 30) : [],
  };

  // strip null/undefined to keep logs tidy
  for (const k of Object.keys(meta)) {
    if (meta[k] == null || meta[k] === "") delete meta[k];
  }

  return meta;
}

function wrapResolverMap(kind: "Query" | "Mutation", map: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const [name, fn] of Object.entries(map || {})) {
    if (typeof fn !== "function") {
      out[name] = fn;
      continue;
    }

    out[name] = async (...resolverArgs: unknown[]) => {
      const args = resolverArgs.length >= 2 ? resolverArgs[1] : undefined;
      const ctx = resolverArgs.length >= 3 ? resolverArgs[2] : undefined;
      const start = Date.now();
      const meta = buildResolverMeta(kind, name, args, ctx);

      void logAsync("info", "graphql", `${kind}.${name} called`, meta);
      void logAsync("debug", "graphql", `${kind}.${name} args`, meta);

      try {
        const result = await Promise.resolve((fn as (...a: unknown[]) => unknown)(...resolverArgs));
        void logAsync("info", "graphql", `${kind}.${name} success`, {
          ...meta,
          duration_ms: Date.now() - start,
        });
        return result;
      } catch (err) {
        void logAsync(isExpectedGraphqlError(err) ? "warn" : "error", "graphql", `${kind}.${name} failed`, {
          ...meta,
          duration_ms: Date.now() - start,
          error: serializeError(err, ctx),
        });
        throw err;
      }
    };
  }
  return out;
}

function encodeMessageCursor(createdAt: any, id: any) {
  const payload = {
    created_at: toIso(createdAt),
    id: String(id),
  };
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

function decodeMessageCursor(cursor?: string | null): { created_at: string; id: string } | null {
  if (!cursor) return null;

  try {
    const decoded = Buffer.from(String(cursor), "base64url").toString("utf8");
    const parsed = JSON.parse(decoded) as { created_at?: string; id?: string };
    const created_at = String(parsed?.created_at || "").trim();
    const id = String(parsed?.id || "").trim();
    if (!created_at || !id) return null;
    return { created_at, id };
  } catch {
    return null;
  }
}

async function hydrateMessagesWithReplies(rows: any[]) {
  const replyIds = rows
    .map((r: any) => r.reply_to_id)
    .filter((x: any) => !!x);

  const replyMap: Record<string, any> = {};

  if (replyIds.length > 0) {
    const replyQuery = await query(
      `
      SELECT
        m.*,
        row_to_json(u.*) AS sender_json,
        (
          SELECT COALESCE(json_agg(row_to_json(mi.*)), '[]'::json)
          FROM message_images mi
          WHERE mi.message_id = m.id
        ) AS images_json
      FROM messages m
      LEFT JOIN users u ON u.id = m.sender_id
      WHERE m.id = ANY($1::uuid[])
      `,
      [replyIds]
    );

    replyQuery.rows.forEach((m: any) => {
      const audioFileId = m.audio_file_id ?? null;
      const audio = audioFileId
        ? {
            file_id: audioFileId,
            url: buildFileUrlById(Number(audioFileId)),
            mime: m.audio_mime ?? null,
            duration_sec:
              typeof m.audio_duration_sec === "number" ? m.audio_duration_sec : null,
          }
        : null;

      const inferredType =
        String(m.message_type || "").trim() ||
        (m.location_json
          ? "LOCATION"
          : audioFileId
          ? "AUDIO"
          : m.text
          ? "TEXT"
          : "TEXT");

      replyMap[m.id] = {
        id: m.id,
        type: inferredType,
        text: m.text,
        location: m.location_json ?? null,
        audio,
        sender: m.sender_json,
        images: Array.isArray(m.images_json)
          ? m.images_json.map((i: any) => ({
              id: i.id,
              url: i.url,
              file_id: i.file_id ?? null,
              mime: i.mime ?? null,
              width: i.width ?? null,
              height: i.height ?? null,
            }))
          : [],
      };
    });
  }

  return rows.map((r: any) => {
    const createdISO = new Date(r.created_at).toISOString();
    const mr = r.my_receipt_json || null;

    const audioFileId = r.audio_file_id ?? null;
    const audio = audioFileId
      ? {
          file_id: audioFileId,
          url: buildFileUrlById(Number(audioFileId)),
          mime: r.audio_mime ?? null,
          duration_sec:
            typeof r.audio_duration_sec === "number" ? r.audio_duration_sec : null,
        }
      : null;

    const inferredType =
      String(r.message_type || "").trim() ||
      (r.location_json ? "LOCATION" : audioFileId ? "AUDIO" : "TEXT");

    return {
      id: r.id,
      chat_id: r.chat_id,
      created_at: createdISO,
      sender: r.sender_json,

      type: inferredType,
      location: r.location_json ?? null,

      images: Array.isArray(r.images_json)
        ? r.images_json.map((img: any) => ({
            id: img.id,
            url: img.url,
            file_id: img.file_id,
            mime: img.mime || null,
            width: img.width || null,
            height: img.height || null,
          }))
        : [],

      audio,

      text: r.is_deleted ? "" : r.text,
      to_user_ids: r.to_user_ids || [],

      myReceipt: {
        deliveredAt: mr?.delivered_at
          ? new Date(mr.delivered_at).toISOString()
          : createdISO,
        readAt: mr?.read_at ? new Date(mr.read_at).toISOString() : null,
        isRead: !!mr?.is_read,
      },

      readers: Array.isArray(r.readers_json) ? r.readers_json : [],
      readersCount: Number(r.readers_count) || 0,

      is_deleted: r.is_deleted ?? false,
      deleted_at: r.deleted_at ? new Date(r.deleted_at).toISOString() : null,

      reply_to_id: r.reply_to_id || null,
      reply_to: r.reply_to_id ? replyMap[r.reply_to_id] : null,
    };
  });
}

const rawResolvers = {
  JSON: GraphQLJSON,
  Upload: GraphQLUpload,
  Role: {
    // pg returns timestamptz as Date; GraphQLString would send epoch millis and /admin/roles
    // would render "Invalid Date" (CLAUDE.local.md trap 1).
    created_at: (parent: any) => (parent?.created_at instanceof Date ? parent.created_at.toISOString() : parent?.created_at),
    updated_at: (parent: any) => (parent?.updated_at instanceof Date ? parent.updated_at.toISOString() : parent?.updated_at),
    user_count: async (parent: any, _: any, ctx: any) => {
      const roleId = parent?.id;
      if (!roleId) return 0;
      const { platform, tenantId } = await requireUserAdmin(ctx, "user.view");
      try {
        const { rows } = await query(
          `SELECT COUNT(*)::int AS count FROM users WHERE role_id = $1
             ${platform ? "" : "AND tenant_id = $2 AND is_platform_admin = FALSE"}`,
          platform ? [roleId] : [roleId, tenantId]
        );
        return rows[0]?.count || 0;
      } catch (err) {
        console.error('[Role.user_count] Error counting users:', sanitizeLogValue(err));
        return 0;
      }
    },
  },
  Notification: {
    created_at: (parent: any) => isoTimestampValue(parent?.created_at),
  },
  Comment: {
    created_at: (parent: any) => isoTimestampValue(parent?.created_at),
    updated_at: (parent: any) => isoTimestampValue(parent?.updated_at ?? parent?.created_at),
  },
  User: {
    created_at: (parent: any) => isoTimestampValue(parent?.created_at),
    email: (parent: any, _: any, ctx: any) => canReadStaffContact(parent, ctx) ? parent?.email ?? null : null,
    phone: (parent: any, _: any, ctx: any) => canReadStaffContact(parent, ctx) ? parent?.phone ?? null : null,
    themePreference: (parent: any) => parent?.themePreference ?? parent?.theme_preference ?? null,
    roleDetails: async (parent: any) => {
      const roleId = parent?.role_id;
      if (!roleId) return null;

      try {
        const { rows } = await query(
          `SELECT id, name, description, is_active, created_at, updated_at FROM roles WHERE id = $1 LIMIT 1`,
          [roleId]
        );
        return rows[0] || null;
      } catch (err) {
        console.error('[User.roleDetails] Error fetching role:', sanitizeLogValue(err));
        return null;
      }
    },
    // ให้ platform admin เห็นว่า user นี้เป็นของร้านไหน (หน้า /admin/users แสดง user ข้ามร้านได้
    // แต่ไม่เคยบอกว่า user เป็นของร้านไหนเลย) — user ที่ไม่มี tenant_id (เช่นบัญชีระบบเก่า) คืน null
    tenantName: async (parent: any) => {
      if (!parent?.tenant_id || !parent?.__staffContactVisible) return null;
      try {
        return await getTenantName(parent.tenant_id);
      } catch (err) {
        console.error('[User.tenantName] Error fetching tenant name:', sanitizeLogValue(err));
        return null;
      }
    },
    // pg คืน timestamp เป็น Date object — ต้อง .toISOString() เองก่อนคืนใน field ที่เป็น String
    // (ไม่งั้น GraphQLString.serialize เรียก .valueOf() ได้ epoch number แทน — เจอบั๊กแบบนี้มาแล้วหลายที่
    // ในโปรเจกต์นี้ เช่น created_at ของ User เอง ที่หน้า list ต้อง workaround ด้วย new Date(Number(d)))
    lastLoginAt: (parent: any) => {
      const v = parent?.last_login_at;
      if (!v) return null;
      return v instanceof Date ? v.toISOString() : String(v);
    },
  },
  Message: {
    type: (parent: any) => {
      const direct = String(parent?.type ?? parent?.message_type ?? "").trim();
      if (direct) return direct;

      const hasLocation = !!(parent?.location ?? parent?.location_json);
      if (hasLocation) return "LOCATION";

      const hasAudio = !!(parent?.audio ?? parent?.audio_file_id);
      if (hasAudio) return "AUDIO";

      const text = String(parent?.text ?? "").trim();
      if (text) return "TEXT";

      return "TEXT";
    },
    location: (parent: any) => {
      return parent?.location ?? parent?.location_json ?? null;
    },
  },
  Query: {
    _health: async() =>{
      console.error("[health] called");

      return `ok`;
    } ,
    me: async (_: any, {  }: { }, ctx: any) => {
      const { author_id, scope, isAuthenticated } = requireAuth(ctx, { optional: true });
      console.log("[Query] me :", author_id);

      const { rows } = await query(`SELECT * FROM users WHERE id=$1 LIMIT 1`, [author_id]);
      return rows[0];
    },
    meRole: async (_:any, __:any, ctx:any) => ctx.role || "Subscriber",
    bmsSupportTickets: async (_: any, args: any, ctx: any) => {
      await requirePlatformOnly(ctx);
      const page = Math.max(1, Number(args.page || 1));
      const pageSize = Math.min(100, Math.max(1, Number(args.pageSize || 20)));
      const where: string[] = [];
      const params: any[] = [];

      if (args.status) {
        params.push(String(args.status));
        where.push(`status = $${params.length}`);
      }
      if (args.topic) {
        params.push(String(args.topic));
        where.push(`topic = $${params.length}`);
      }
      if (args.q) {
        params.push(`%${String(args.q).trim()}%`);
        where.push(`(ticket_id ILIKE $${params.length} OR email ILIKE $${params.length} OR name ILIKE $${params.length} OR subject ILIKE $${params.length})`);
      }

      const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
      const totalRes = await query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM support_tickets ${whereSql}`,
        params
      );
      params.push(pageSize, (page - 1) * pageSize);
      const rows = await query<any>(
        `SELECT id, ticket_id, name, email, phone, topic, subject, message, ref, page_url,
                user_agent, ip, status, created_at, updated_at, closed_at, diagnostic_bundle_id
           FROM support_tickets
          ${whereSql}
          ORDER BY created_at DESC
          LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params
      );
      const ticketIds = rows.rows.map((row: any) => row.id);
      const commentsByTicket = new Map<string, any[]>();
      if (ticketIds.length > 0) {
        const commentRows = await query<any>(
          `SELECT id, ticket_id, author_id, author_email, from_status, to_status, body, created_at
             FROM support_ticket_comments
            WHERE ticket_id = ANY($1::uuid[])
            ORDER BY created_at DESC`,
          [ticketIds]
        );
        for (const comment of commentRows.rows) {
          const key = String(comment.ticket_id);
          commentsByTicket.set(key, [...(commentsByTicket.get(key) || []), comment]);
        }
      }

      return {
        total: Number(totalRes.rows[0]?.count || 0),
        items: rows.rows.map((row: any) => mapSupportTicket(row, commentsByTicket.get(String(row.id)) || [])),
      };
    },
    // resolver: posts
    posts: async (_: any, { search }: { search?: string }, ctx: any) => {
      const { author_id, scope, isAuthenticated } = requireAuth(ctx, {  optionalWeb: true, optionalAndroid: true });

      const params: any[] = [];
      let sql = `
        SELECT
          p.*,
          row_to_json(u) AS author_json,

          -- images
          (
            SELECT COALESCE(json_agg(json_build_object('id', f.id, 'relpath', f.relpath)), '[]'::json)
            FROM post_images pi
            JOIN files f ON f.id = pi.file_id
            WHERE pi.post_id = p.id
          ) AS images,

          -- bookmarks
          COALESCE(
            JSONB_AGG(DISTINCT JSONB_BUILD_OBJECT('user_id', bm.user_id))
            FILTER (WHERE bm.user_id IS NOT NULL),
            '[]'::JSONB
          ) AS bookmarks

        FROM posts p
        LEFT JOIN users u ON p.author_id = u.id
        LEFT JOIN bookmarks bm ON bm.post_id = p.id
        WHERE p.status = 'public'
      `;

      if (search) {
        sql += ` AND (p.title ILIKE $1 OR EXISTS (
          SELECT 1 FROM post_tel_numbers t WHERE t.post_id = p.id AND t.tel ILIKE $1
        )) `;
        params.push(`%${search}%`);
      }

      sql += ` GROUP BY p.id, u.id ORDER BY p.created_at DESC`;

      const { rows } = await query(sql, params);

      return rows.map((r: any) => ({
        ...r,
        author: r.author_json,
        images: (r.images || []).map((it: any) => ({
          id: it.id,
          url: buildFileUrlById(it.id),
        })),
        bookmarks: r.bookmarks || [],
        isBookmarked:
          Array.isArray(r.bookmarks) && author_id
            ? r.bookmarks.some((b: any) => b.user_id === author_id)
            : false,
      }));
    },
    postsPaged: async (
      _: any,
      { search, limit, offset }: { search?: string; limit: number; offset: number },
      ctx: any
    ) => {
      const { author_id, scope, isAuthenticated } = requireAuth(ctx, { optionalWeb: true, optionalAndroid: true });

      const params: any[] = [];
      let whereSql = "";

      /* --------------------------------------
      * 🔎 SEARCH: title, phone, bank account
      * -------------------------------------- */
      if (search) {
        params.push(`%${search}%`); // $1
        const idx = params.length;

        whereSql = `
          WHERE (
            p.title ILIKE $${idx}
            OR EXISTS (
              SELECT 1 FROM post_tel_numbers t
              WHERE t.post_id = p.id
              AND t.tel ILIKE $${idx}
            )
            OR EXISTS (
              SELECT 1 FROM post_seller_accounts s
              WHERE s.post_id = p.id
              AND (
                s.seller_account ILIKE $${idx}
                OR s.bank_name ILIKE $${idx}
                OR s.bank_id ILIKE $${idx}
              )
            )
          )
        `;
      }

      /* --------------------------------------
      * 💡 ALWAYS enforce public status
      * -------------------------------------- */
      if (whereSql.trim() === "") {
        whereSql = `WHERE p.status = 'public'`;
      } else {
        whereSql += ` AND p.status = 'public'`;
      }

      /* --------------------------------------
      * ⭐ is_bookmarked (current user)
      * -------------------------------------- */
      let isBookmarkedSelect = `false AS is_bookmarked`;
      if (author_id) {
        params.push(author_id);
        const meIdx = params.length;

        isBookmarkedSelect = `
          EXISTS (
            SELECT 1 FROM bookmarks bm
            WHERE bm.post_id = p.id
              AND bm.user_id = $${meIdx}
          ) AS is_bookmarked
        `;
      }

      /* --------------------------------------
      * LIMIT / OFFSET
      * -------------------------------------- */
      params.push(limit, offset);
      const limitIdx = params.length - 1;
      const offsetIdx = params.length;

      const sql = `
        SELECT
          COUNT(*) OVER() AS total,
          p.*,
          row_to_json(u) AS author_json,

          -- ✅ facebook permalink (จาก social_posts)
          sp_fb.permalink_url AS fb_permalink_url,
          sp_fb.published_at  AS fb_published_at,
          sp_fb.status        AS fb_status,
          sp_fb.social_post_id AS fb_social_post_id,

          -- images
          (
            SELECT json_agg(json_build_object('id', f.id, 'relpath', f.relpath) ORDER BY pi.id)
            FROM post_images pi
            JOIN files f ON f.id = pi.file_id
            WHERE pi.post_id = p.id
          ) AS images_json,

          -- tel numbers
          (
            SELECT json_agg(json_build_object('id', t.id, 'tel', t.tel) ORDER BY t.created_at)
            FROM post_tel_numbers t
            WHERE t.post_id = p.id
          ) AS tel_numbers_json,

          -- seller accounts
          (
            SELECT json_agg(
              json_build_object(
                'id', s.id,
                'bank_id', s.bank_id,
                'bank_name', s.bank_name,
                'seller_account', s.seller_account
              )
              ORDER BY s.created_at
            )
            FROM post_seller_accounts s
            WHERE s.post_id = p.id
          ) AS seller_accounts_json,

          -- 🔢 comments count
          (
            SELECT COUNT(*)
            FROM comments c
            WHERE c.post_id = p.id
          ) AS comments_count,

          -- is_bookmarked
          ${isBookmarkedSelect}

        FROM posts p
        LEFT JOIN users u ON p.author_id = u.id

        -- ✅ JOIN social_posts เฉพาะ facebook (แถวเดียว)
        LEFT JOIN social_posts sp_fb
          ON sp_fb.post_id = p.id
        AND sp_fb.platform = 'facebook'

        ${whereSql}
        ORDER BY p.created_at DESC
        LIMIT $${limitIdx} OFFSET $${offsetIdx}
      `;

      const { rows } = await query(sql, params);
      const total = rows[0]?.total ? Number(rows[0].total) : 0;

      const items = rows.map((r: any) => ({
        ...r,
        author: r.author_json,

        images: (r.images_json || []).map((it: any) => ({
          id: it.id,
          url: buildFileUrlById(it.id),
        })),

        tel_numbers: (r.tel_numbers_json || []).map((t: any) => ({
          id: t.id,
          tel: t.tel,
        })),

        seller_accounts: (r.seller_accounts_json || []).map((s: any) => ({
          id: s.id,
          bank_id: s.bank_id,
          bank_name: s.bank_name,
          seller_account: s.seller_account,
        })),

        comments_count: Number(r.comments_count || 0),
        is_bookmarked: !!r.is_bookmarked,

        // ✅ เพิ่ม fields สำหรับหน้า list
        fb_permalink_url: r.fb_permalink_url ?? null,
        fb_published_at: r.fb_published_at ?? null,
        fb_status: r.fb_status ?? null,
        fb_social_post_id: r.fb_social_post_id ?? null,
      }));

      return { items, total };
    },
    post: async (_: any, { id }: { id: string }, ctx: any) => {
      const { author_id, scope, isAuthenticated } = requireAuth(ctx, {  optionalWeb: true, optionalAndroid: true });

      // ✅ 1) ดึง post + author + province + is_bookmarked + social_posts (facebook)
      const { rows } = await query(
        `
        SELECT
          p.*,
          row_to_json(u) AS author_json,
          pr.name_th AS province_name,

          -- ✅ social (facebook)
          sp_fb.permalink_url AS fb_permalink_url,
          sp_fb.published_at  AS fb_published_at,
          sp_fb.status        AS fb_status,
          sp_fb.social_post_id AS fb_social_post_id,

          -- ✅ คำนวณ is_bookmarked แบบไม่เป็น null
          CASE
            WHEN $2::uuid IS NULL THEN false
            ELSE EXISTS (
              SELECT 1 FROM bookmarks b
              WHERE b.post_id = p.id AND b.user_id = $2::uuid
            )
          END AS is_bookmarked

        FROM posts p
        LEFT JOIN users u ON p.author_id = u.id
        LEFT JOIN provinces pr ON pr.id = p.province_id

        -- ✅ JOIN social_posts เฉพาะ facebook (แถวเดียว)
        LEFT JOIN social_posts sp_fb
          ON sp_fb.post_id = p.id
        AND sp_fb.platform = 'facebook'

        WHERE p.id = $1 AND (p.status = 'public' OR p.author_id = $2 OR $3::boolean)
        `,
        [id, author_id ?? null, await canModerateCommunityPosts(ctx)]
      );

      const r = rows[0];
      if (!r) return null;

      // ✅ 2) images
      const { rows: imgs } = await query(
        `
        SELECT f.id, f.relpath
        FROM post_images pi
        JOIN files f ON f.id = pi.file_id
        WHERE pi.post_id = $1
        ORDER BY pi.id
        `,
        [id]
      );

      // ✅ 3) tel_numbers
      const { rows: telNumbers } = await query(
        `
        SELECT id, tel, created_at
        FROM post_tel_numbers
        WHERE post_id = $1
        ORDER BY created_at ASC
        `,
        [id]
      );

      // ✅ 4) seller_accounts
      const { rows: sellerAccounts } = await query(
        `
        SELECT id, bank_id, bank_name, seller_account, created_at
        FROM post_seller_accounts
        WHERE post_id = $1
        ORDER BY created_at ASC
        `,
        [id]
      );

      return {
        ...r,

        // ✅ เพิ่มฟิลด์ auto_publish (กัน null -> boolean เสมอ)
        auto_publish: !!r.auto_publish,

        author: r.author_json,
        province_name: r.province_name || null,
        is_bookmarked: !!r.is_bookmarked,

        images: (imgs || []).map((it: any) => ({
          id: it.id,
          url: buildFileUrlById(it.id),
        })),

        tel_numbers: telNumbers || [],
        seller_accounts: sellerAccounts || [],

        // ✅ social (facebook) ที่เว็บจะใช้ทำปุ่ม "ไปที่โพสต์"
        fb_permalink_url: r.fb_permalink_url ?? null,
        fb_published_at: r.fb_published_at ?? null,
        fb_status: r.fb_status ?? null,
        fb_social_post_id: r.fb_social_post_id ?? null,
      };
    },
    myPosts: async (_: unknown, { search }: { search?: string }, ctx: any) => {
      const { author_id } = requireAuth(ctx);
      return listOwnPosts(String(author_id), search);
    },
    getOrCreateDm: async (_:any, { user_id }:{user_id:string}, ctx: any) => {
      const { author_id, scope, isAuthenticated } = requireAuth(ctx);
      console.log("[Query] getOrCreateDm :", author_id);

      if (!author_id) throw new Error("No demo user found");
      const actorId = String(author_id);
      const peerId = String(user_id || "");
      if (!UUID_RE.test(peerId) || peerId === actorId) {
        throw new GraphQLError("Invalid direct-message recipient", {
          extensions: { code: "BAD_USER_INPUT", http: { status: 400 } },
        });
      }

      // Serialize the unordered pair and create the room + both memberships in
      // one transaction. Invalid peers and concurrent first messages cannot
      // leave orphan/duplicate DM rows behind.
      const pairKey = [actorId, peerId].sort().join(":");
      const { result } = await runInTransaction(actorId, async (client) => {
        await client.query(
          `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
          [`community-dm:${pairKey}`]
        );

        const peer = await client.query(`SELECT 1 FROM users WHERE id = $1 LIMIT 1`, [peerId]);
        if (!peer.rowCount) {
          throw new GraphQLError("Direct-message recipient not found", {
            extensions: { code: "BAD_USER_INPUT", http: { status: 400 } },
          });
        }

        const existing = await client.query(
          `SELECT c.* FROM chats c
           JOIN chat_members m1 ON m1.chat_id = c.id AND m1.user_id = $1
           JOIN chat_members m2 ON m2.chat_id = c.id AND m2.user_id = $2
           WHERE c.is_group = false
           LIMIT 1`,
          [actorId, peerId]
        );
        if (existing.rows[0]) return existing.rows[0];

        const created = await client.query(
          `INSERT INTO chats(is_group, created_by) VALUES(false, $1) RETURNING *`,
          [actorId]
        );
        const chat = created.rows[0];
        await client.query(
          `INSERT INTO chat_members(chat_id, user_id)
           VALUES ($1,$2),($1,$3)
           ON CONFLICT DO NOTHING`,
          [chat.id, actorId, peerId]
        );
        return chat;
      });
      return result;
    },
    myChats: async (_: any, { }: {}, ctx: any) => {
      const { author_id, scope, isAuthenticated } = requireAuth(ctx);

      const { rows } = await query(
        `
        SELECT
          c.*,
          row_to_json(uc.*) AS creator_json,

          -- last message + images
          (
            SELECT json_build_object(
              'id', lm.id,
              'chat_id', lm.chat_id,
              'text', lm.text,
              'created_at', lm.created_at,
              'sender_id', lm.sender_id,
              'audio_file_id', lm.audio_file_id,
              'audio_mime', lm.audio_mime,
              'audio_duration_sec', lm.audio_duration_sec,
              'images',
              (
                SELECT COALESCE(json_agg(row_to_json(mi.*)), '[]'::json)
                FROM message_images mi
                WHERE mi.message_id = lm.id
              )
            )
            FROM messages lm
            WHERE lm.chat_id = c.id
            ORDER BY lm.created_at DESC
            LIMIT 1
          ) AS last_message_json

        FROM chats c
        LEFT JOIN users uc ON c.created_by = uc.id
        WHERE EXISTS (
          SELECT 1
          FROM chat_members m
          WHERE m.chat_id = c.id AND m.user_id = $1
        )
        ORDER BY c.created_at DESC
        `,
        [author_id]
      );

      const out: any[] = [];

      for (const c of rows) {
        const mem = await query(
          `
          SELECT 
            u.id, u.name, u.avatar, u.phone, u.email,
            u.role, u.created_at, u.username, u.language
          FROM chat_members m
          JOIN users u ON m.user_id = u.id
          WHERE m.chat_id = $1
          `,
          [c.id]
        );

        let lastMessage = null;
        let lastMessageAt: string | null = null;

        if (c.last_message_json) {
          const lm = c.last_message_json;

          lastMessageAt = lm.created_at;//new Date(lm.created_at).toISOString();

          // แปลง images ให้เป็น array เสมอ
          const rawImages = Array.isArray(lm.images) ? lm.images : [];

          lastMessage = {
            id: lm.id,
            chat_id: lm.chat_id,
            text: lm.text || "",
            created_at: lastMessageAt,
            sender_id: lm.sender_id,

            audio: lm.audio_file_id
              ? {
                  file_id: lm.audio_file_id,
                  url: buildFileUrlById(Number(lm.audio_file_id)),
                  mime: lm.audio_mime ?? null,
                  duration_sec:
                    typeof lm.audio_duration_sec === "number"
                      ? lm.audio_duration_sec
                      : null,
                }
              : null,

            images: rawImages.map((img: any) => ({
              id: img.id,
              url: img.url,
              file_id: img.file_id ?? null,
              mime: img.mime ?? null,
              width: img.width ?? null,
              height: img.height ?? null,
            })),

            // ฟิลด์อื่น ๆ เดี๋ยวให้ resolver ของ Message จัดการต่อ
            to_user_ids: [],
            is_deleted: false,
            deleted_at: null,
            myReceipt: null,
            readers: [],
            readersCount: 0,
          };
        }

        out.push({
          id: c.id,
          name: c.name,
          is_group: c.is_group,
          is_undeletable: c.is_undeletable ?? false,
          created_at: new Date(c.created_at).toISOString(),
          created_by: c.creator_json,
          members: mem.rows,
          last_message: lastMessage,
          last_message_at: lastMessageAt,
        });
      }
      // console.log("[Query] myChats :", out);
      return out;
    },
    myChatSettings: async (_: any, { chat_id }: { chat_id: string }, ctx: any) => {
      const { author_id } = requireAuth(ctx);

      const { rows } = await query(
        `
        SELECT
          COALESCE(is_muted, false) AS is_muted,
          COALESCE(notifications_enabled, true) AS notifications_enabled
        FROM chat_members
        WHERE chat_id = $1 AND user_id = $2
        LIMIT 1
        `,
        [chat_id, author_id]
      );

      if (!rows[0]) {
        throw new Error("Chat membership not found");
      }

      return {
        is_muted: !!rows[0].is_muted,
        notifications_enabled: !!rows[0].notifications_enabled,
      };
    },
    myBookmarks: async (_: any, { limit = 20, offset = 0 }: any, ctx: any) => {
      const { author_id, scope, isAuthenticated } = requireAuth(ctx);
      console.log("[Query] myBookmarks :",  author_id);

      const { rows } = await query(
        `
        SELECT p.*, row_to_json(u) AS author_json,
               (
                 SELECT json_agg(json_build_object('id', f.id, 'relpath', f.relpath))
                 FROM post_images pi
                 JOIN files f ON f.id = pi.file_id
                 WHERE pi.post_id = p.id
               ) AS images_json
        FROM bookmarks b
        JOIN posts p ON b.post_id = p.id
        LEFT JOIN users u ON p.author_id = u.id
        WHERE b.user_id = $1 AND (p.status = 'public' OR p.author_id = $1)
        ORDER BY b.created_at DESC
        LIMIT $2 OFFSET $3
        `,
        [author_id, limit, offset]
      );

      return rows.map((r: any) => ({
        ...r,
        author: r.author_json,
        images: (r.images_json || []).map((it: any) => ({
          id: it.id,
          url: buildFileUrlById(it.id),
        })),
        is_bookmarked: true
      }));
    },
    messages: async (
      _: any,
      {
        chat_id,
        limit = 50,
        offset = 0,
        includeDeleted = false,
      }: {
        chat_id: string;
        limit?: number;
        offset?: number;
        includeDeleted?: boolean;
      },
      ctx: any
    ) => {
      const { author_id, scope, isAuthenticated } = requireAuth(ctx);

      const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 100);
      const safeOffset = Math.max(Number(offset) || 0, 0);

      console.log("[Query] messages :", author_id, safeLimit, safeOffset);

      const filter = includeDeleted ? "" : "AND m.deleted_at IS NULL";

      const { rows } = await query(
        `
        SELECT
          m.*,
          (m.deleted_at IS NOT NULL) AS is_deleted,
          row_to_json(u.*) AS sender_json,

          (
            SELECT COALESCE(json_agg(row_to_json(mi.*)), '[]'::json)
            FROM message_images mi
            WHERE mi.message_id = m.id
          ) AS images_json,

          (
            SELECT json_build_object(
              'delivered_at', r.delivered_at,
              'read_at',      r.read_at,
              'is_read',      (r.read_at IS NOT NULL)
            )
            FROM message_receipts r
            WHERE r.message_id = m.id AND r.user_id = $2
            LIMIT 1
          ) AS my_receipt_json,

          (
            SELECT COALESCE(json_agg(row_to_json(ru.*) ORDER BY r2.read_at ASC), '[]'::json)
            FROM message_receipts r2
            JOIN users ru ON ru.id = r2.user_id
            WHERE r2.message_id = m.id AND r2.read_at IS NOT NULL
          ) AS readers_json,

          (
            SELECT COUNT(*)::INT
            FROM message_receipts r3
            WHERE r3.message_id = m.id AND r3.read_at IS NOT NULL
          ) AS readers_count

        FROM messages m
        LEFT JOIN users u ON u.id = m.sender_id
        WHERE m.chat_id = $1
          AND EXISTS (
            SELECT 1 FROM chat_members cm
             WHERE cm.chat_id = m.chat_id AND cm.user_id = $2
          )
          ${filter}
        ORDER BY m.created_at DESC, m.id DESC
        LIMIT $3 OFFSET $4
        `,
        [chat_id, author_id, safeLimit, safeOffset]
      );

      const results = await hydrateMessagesWithReplies(rows);

      console.log("[Query] messages", chat_id, results.length);
      return results;
    },
    messagesConnection: async (
      _: any,
      {
        chat_id,
        limit = 30,
        cursor,
        includeDeleted = false,
      }: {
        chat_id: string;
        limit?: number;
        cursor?: string | null;
        includeDeleted?: boolean;
      },
      ctx: any
    ) => {
      const { author_id } = requireAuth(ctx);
      const safeLimit = Math.min(Math.max(Number(limit) || 30, 1), 100);

      const decoded = decodeMessageCursor(cursor);
      if (cursor && !decoded) {
        throw new GraphQLError("Invalid cursor", {
          extensions: { code: "BAD_USER_INPUT" },
        });
      }

      const filter = includeDeleted ? "" : "AND m.deleted_at IS NULL";
      const cursorSql = decoded
        ? `AND (m.created_at, m.id) < ($4::timestamptz, $5::uuid)`
        : "";

      const params = decoded
        ? [chat_id, author_id, safeLimit + 1, decoded.created_at, decoded.id]
        : [chat_id, author_id, safeLimit + 1];

      const { rows } = await query(
        `
        SELECT
          m.*,
          (m.deleted_at IS NOT NULL) AS is_deleted,
          row_to_json(u.*) AS sender_json,

          (
            SELECT COALESCE(json_agg(row_to_json(mi.*)), '[]'::json)
            FROM message_images mi
            WHERE mi.message_id = m.id
          ) AS images_json,

          (
            SELECT json_build_object(
              'delivered_at', r.delivered_at,
              'read_at',      r.read_at,
              'is_read',      (r.read_at IS NOT NULL)
            )
            FROM message_receipts r
            WHERE r.message_id = m.id AND r.user_id = $2
            LIMIT 1
          ) AS my_receipt_json,

          (
            SELECT COALESCE(json_agg(row_to_json(ru.*) ORDER BY r2.read_at ASC), '[]'::json)
            FROM message_receipts r2
            JOIN users ru ON ru.id = r2.user_id
            WHERE r2.message_id = m.id AND r2.read_at IS NOT NULL
          ) AS readers_json,

          (
            SELECT COUNT(*)::INT
            FROM message_receipts r3
            WHERE r3.message_id = m.id AND r3.read_at IS NOT NULL
          ) AS readers_count

        FROM messages m
        LEFT JOIN users u ON u.id = m.sender_id
        WHERE m.chat_id = $1
          AND EXISTS (
            SELECT 1 FROM chat_members cm
             WHERE cm.chat_id = m.chat_id AND cm.user_id = $2
          )
          ${filter}
        ${cursorSql}
        ORDER BY m.created_at DESC, m.id DESC
        LIMIT $3
        `,
        params
      );

      const hasMore = rows.length > safeLimit;
      const pageRows = hasMore ? rows.slice(0, safeLimit) : rows;
      const items = await hydrateMessagesWithReplies(pageRows);
      const last = pageRows[pageRows.length - 1];

      return {
        items,
        hasMore,
        nextCursor: hasMore && last ? encodeMessageCursor(last.created_at, last.id) : null,
      };
    },
    roles: async (_: any, __: any, ctx: any) => {
      await requireUserAdmin(ctx, "user.view");

      try {
        const { rows } = await query(
          `SELECT id, name, description, is_active, created_at, updated_at 
           FROM roles 
           ORDER BY name ASC`
        );
        return rows;
      } catch (err) {
        console.error('[Query.roles] Error fetching roles:', sanitizeLogValue(err));
        return [];
      }
    },
    role: async (_: any, { id }: { id: string }, ctx: any) => {
      await requireUserAdmin(ctx, "user.view");

      try {
        const { rows } = await query(
          `SELECT id, name, description, is_active, created_at, updated_at 
           FROM roles 
           WHERE id = $1 
           LIMIT 1`,
          [id]
        );
        return rows[0] || null;
      } catch (err) {
        console.error('[Query.role] Error fetching role:', sanitizeLogValue(err));
        return null;
      }
    },
    users: async (
      _: any,
      { search, limit = 10, offset = 0 }: { search?: string; limit?: number; offset?: number },
      ctx: any
    ) => {
      const auth = requireAuth(ctx);

      // กัน limit โหด ๆ
      const safeLimit = Math.min(Math.max(limit || 10, 1), 100);
      const safeOffset = Math.max(offset || 0, 0);

      const conds: string[] = [];
      const params: any[] = [];

      if (search) {
        params.push(`%${search}%`);
        const p = `$${params.length}`;
        conds.push(auth.scope === "admin"
          ? `(name ILIKE ${p} OR phone ILIKE ${p} OR email ILIKE ${p})`
          : `name ILIKE ${p}`);
      }

      // Public social discovery cannot enumerate shop staff or their contact data.
      if (auth.scope === "admin") {
        const { platform, tenantId } = await requireUserAdmin(ctx, "user.view");
        if (!platform) {
          params.push(tenantId);
          conds.push(`tenant_id = $${params.length}`);
          conds.push(`is_platform_admin = FALSE`);
        }
      } else {
        conds.push(`tenant_id IS NULL AND is_platform_admin = FALSE`);
      }

      const where = conds.length ? `WHERE ${conds.join(" AND ")}` : ``;

      // total
      const totalRes = await query<{ total: string }>(
        `SELECT COUNT(*)::text AS total FROM users ${where}`,
        params
      );
      const total = Number(totalRes.rows[0]?.total || 0);

      // items
      const limitPos = params.length + 1;
      const offsetPos = params.length + 2;

      const itemsRes = await query(
        `
        SELECT ${auth.scope === "admin" ? "*" :
          "id, name, avatar, role, role_id, created_at, username, language, notifications_enabled, is_platform_admin"}
        FROM users
        ${where}
        ORDER BY created_at DESC
        LIMIT $${limitPos} OFFSET $${offsetPos}
        `,
        [...params, safeLimit, safeOffset]
      );

      return { items: auth.scope === "admin"
        ? itemsRes.rows.map((row: any) => ({ ...row, __staffContactVisible: true }))
        : itemsRes.rows, total };
    },
    user: async (_: any, { id }: { id: string }, ctx: any) => {
      const { author_id, scope } = requireAuth(ctx, {  optionalWeb: true, optionalAndroid: true });
      console.log("[Query] user", id, author_id);

      if (scope === "admin") {
        const { platform, tenantId } = await requireUserAdmin(ctx, "user.view");
        if (!platform) {
          const { rows } = await query(
            `SELECT * FROM users
              WHERE id = $1 AND tenant_id = $2 AND is_platform_admin = FALSE
              LIMIT 1`,
            [id, tenantId]
          );
          return rows[0] ? { ...rows[0], __staffContactVisible: true } : null;
        }
        const row = await getUserById(id);
        return row ? { ...row, __staffContactVisible: true } : null;
      }

      if (String(id) === String(author_id)) return await getUserById(id);
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) return null;
      const { rows } = await query(
        `SELECT id, name, avatar, role, role_id, created_at, username, language,
                notifications_enabled, is_platform_admin
           FROM users WHERE id=$1 AND tenant_id IS NULL AND is_platform_admin=FALSE LIMIT 1`,
        [id]
      );
      return rows[0] ?? null;
    },
    postsByUserId: async (_: any, { user_id }: { user_id: string }, ctx: any) => {
      const { author_id, scope, isAuthenticated } = requireAuth(ctx, {  optionalWeb: true, optionalAndroid: true });

      const params: any[] = [user_id, author_id ?? null, await canModerateCommunityPosts(ctx)];
      const sql = `
        SELECT
          p.*,
          row_to_json(u) AS author_json,

          -- tel_numbers
          (
            SELECT COALESCE(
              json_agg(
                json_build_object(
                  'id', t.id,
                  'tel', t.tel
                )
              ),
              '[]'::json
            )
            FROM post_tel_numbers t
            WHERE t.post_id = p.id
          ) AS tel_numbers,

          -- seller_accounts
          (
            SELECT COALESCE(
              json_agg(
                json_build_object(
                  'id', sa.id,
                  'bank_id', sa.bank_id,
                  'bank_name', sa.bank_name,
                  'seller_account', sa.seller_account
                )
              ),
              '[]'::json
            )
            FROM post_seller_accounts sa
            WHERE sa.post_id = p.id
          ) AS seller_accounts,

          -- images
          (
            SELECT COALESCE(
              json_agg(
                json_build_object('id', f.id, 'relpath', f.relpath)
              ),
              '[]'::json
            )
            FROM post_images pi
            JOIN files f ON f.id = pi.file_id
            WHERE pi.post_id = p.id
          ) AS images,

          -- bookmarks
          COALESCE(
            JSONB_AGG(DISTINCT JSONB_BUILD_OBJECT('user_id', bm.user_id))
            FILTER (WHERE bm.user_id IS NOT NULL),
            '[]'::JSONB
          ) AS bookmarks

        FROM posts p
        LEFT JOIN users u ON p.author_id = u.id
        LEFT JOIN bookmarks bm ON bm.post_id = p.id
        WHERE p.author_id = $1 AND (p.status = 'public' OR p.author_id = $2 OR $3::boolean)
        GROUP BY p.id, u.id
        ORDER BY p.created_at DESC
      `;

      const { rows } = await query(sql, params);

      return rows.map((r: any) => ({
        ...r,
        author: r.author_json,
        images: (r.images || []).map((it: any) => ({
          id: it.id,
          url: buildFileUrlById(it.id),
        })),

        // ✅ ไม่ให้เป็น null
        tel_numbers: (r.tel_numbers || []).map((it: any) => ({
          id: it.id,
          tel: it.tel,
        })),

        seller_accounts: (r.seller_accounts || []).map((it: any) => ({
          id: it.id,
          bank_id: it.bank_id,
          bank_name: it.bank_name,
          seller_account: it.seller_account,
        })),

        bookmarks: r.bookmarks || [],
        isBookmarked:
          Array.isArray(r.bookmarks) && author_id
            ? r.bookmarks.some((b: any) => b.user_id === author_id)
            : false,
      }));
    },
    unreadCount: async (_:any, { chatId }:{ chatId: string }, ctx:any) => {
      const { author_id, scope, isAuthenticated } = requireAuth(ctx);
      console.log("[Query] unreadCount :", author_id);

      const { rows } = await query(
        `SELECT unread_count FROM chat_unread_counts WHERE user_id=$1 AND chat_id=$2`,
        [author_id, chatId]
      ).catch(()=>({ rows:[] as any[] }));
      if (rows[0]) return Number(rows[0].unread_count || 0);

      const { rows:rows2 } = await query(
        `SELECT COUNT(*)::BIGINT AS unread_count
         FROM messages m
         LEFT JOIN message_receipts r ON r.message_id=m.id AND r.user_id=$1
         WHERE m.chat_id=$2 
          AND m.sender_id <> $1 
          AND (r.read_at IS NULL)
          AND m.deleted_at IS NULL`,
        [author_id, chatId]
      );
      return Number(rows2[0]?.unread_count || 0);
    },
    myUnreadChatCount: async (_: any, __: any, ctx: any) => {
      const { author_id } = requireAuth(ctx);
      const { rows } = await query(
        `
        SELECT COALESCE(SUM(unread_count), 0)::BIGINT AS c
        FROM chat_unread_counts
        WHERE user_id = $1
        `,
        [author_id]
      );
      return Number(rows[0]?.c || 0);
    },
    whoRead: async (_:any, { messageId }:{messageId:string}, ctx:any) => {
      const { author_id, scope, isAuthenticated } = requireAuth(ctx);
      console.log("[Query] whoRead :", author_id);

      const { rows } = await query(
        `SELECT u.* FROM message_receipts r
         JOIN users u ON u.id = r.user_id
         WHERE r.message_id=$1 AND r.read_at IS NOT NULL
         ORDER BY r.read_at ASC`,
        [messageId]
      );
      return rows;
    },
    // stats/pending/latestUsers/latestPosts read users, posts, files and system_logs across every
    // shop, so they are platform-admin views (a signed-in shop or public account is not enough).
    stats: async (_:any, __:any, ctx:any) => {
      await requirePlatformOnly(ctx);
      const { author_id, scope, isAuthenticated } = requireAuth(ctx);
      console.log("[Query] stats :", author_id);

      const results = await Promise.all([
        query(`SELECT COUNT(*)::int AS c FROM users`),
        query(`SELECT COUNT(*)::int AS c FROM posts`),
        query(`SELECT COUNT(*)::int AS c FROM files WHERE deleted_at IS NULL`),
        query(`SELECT COUNT(*)::int AS c FROM system_logs`),
      ]);

      const [users, posts, files, logs] = results.map(( r:any)=> r.rows[0].c);

      return { users, posts, files, logs };
    },
    latestUsers: async (_: any, { limit = 5 }: any, ctx: any) => {
      await requirePlatformOnly(ctx);
      const { author_id, scope, isAuthenticated } = requireAuth(ctx);
      console.log("[Query] latestUsers :", author_id);
      const boundedLimit = Math.min(Math.max(Math.trunc(Number(limit)) || 5, 1), 50);

      const { rows } = await query(
        `SELECT id, name, email, role, created_at, avatar
        FROM users
        ORDER BY created_at DESC
        LIMIT $1`,
        [boundedLimit]
      );

      return rows.map((u: any) => ({
        ...u,
        created_at: toIso(u.created_at),
        avatar: u.avatar || null, // ถ้าไม่มีค่าให้เป็น null
      }));
    },
    latestPosts: async (_: any, { limit = 5 }: any, ctx: any) => {
      await requirePlatformOnly(ctx);
      const { author_id, scope, isAuthenticated } = requireAuth(ctx);
      const boundedLimit = Math.min(Math.max(Math.trunc(Number(limit)) || 5, 1), 50);

      const { rows } = await query(
        `
        SELECT 
          p.id, p.title, p.status, p.created_at,
          (
            SELECT json_agg(json_build_object('id', f.id, 'relpath', f.relpath) ORDER BY pi.id)
            FROM post_images pi
            JOIN files f ON f.id = pi.file_id
            WHERE pi.post_id = p.id
          ) AS images_json
        FROM posts p
        ORDER BY p.created_at DESC
        LIMIT $1
        `,
        [boundedLimit]
      );

      return rows.map((r: any) => ({
        id: r.id,
        title: r.title,
        status: r.status,
        created_at: toIso(r.created_at),
        images: (r.images_json || []).map((it: any) => ({
          id: it.id,
          url: buildFileUrlById(it.id),
        })),
      }));
    },
    pending: async (_:any, __:any, ctx:any) => {
      await requirePlatformOnly(ctx);
      const { author_id, scope, isAuthenticated } = requireAuth(ctx);
      console.log("[Query] pending :", author_id);

      const [posts, users, files, logs] = await Promise.all([
        query(`SELECT COUNT(*)::int AS c FROM posts WHERE status = 'pending'`),
        query(`SELECT COUNT(*)::int AS c FROM users WHERE status = 'invited' OR email_verified = false`),
        query(`SELECT COUNT(*)::int AS c FROM files WHERE category IS NULL AND deleted_at IS NULL`),
        query(`SELECT COUNT(*)::int AS c FROM system_logs WHERE level = 'error' AND created_at >= NOW() - INTERVAL '24 hours'`)
      ]);

      return {
        posts_awaiting_approval: posts.rows[0]?.c || 0,
        users_pending_invite: users.rows[0]?.c || 0,
        files_unclassified: files.rows[0]?.c || 0,
        errors_last24h: logs.rows[0]?.c || 0,
      };
    },
    filesPaged: async (_: any, { search, limit, offset }: any, ctx: any) => {
      const { author_id } = requireAuth(ctx);
      await requirePlatformOnly(ctx);
      console.log("[Query] filesPaged :", author_id);

      const params: any[] = [];
      const conditions = [
        "f.deleted_at IS NULL",
        "f.filename NOT LIKE '%operation-evidence-%'",
      ];
      if (search && search.trim()) {
        params.push(`%${search}%`);
        conditions.push(`(f.original_name ILIKE $${params.length} OR f.filename ILIKE $${params.length})`);
      }
      const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));
      const safeOffset = Math.max(0, Number(offset) || 0);
      params.push(safeLimit, safeOffset);

      const sql = `
        SELECT
          COUNT(*) OVER() AS total,
          f.id, f.filename, f.original_name, f.mimetype, f.size,
          f.created_at, f.updated_at
        FROM files f
        WHERE ${conditions.join(" AND ")}
        ORDER BY f.created_at DESC
        LIMIT $${params.length-1} OFFSET $${params.length}
      `;
      const { rows } = await query(sql, params);
      const total = rows[0]?.total ? Number(rows[0].total) : 0;

      const items = rows.map((r: any) => ({
        ...r,
        // Kept only for backwards-compatible GraphQL shape. Storage keys are
        // server internals and must not be exposed to the browser.
        relpath: "",
        url: buildFileUrlById(r.id),
        thumb: r.mimetype && r.mimetype.startsWith('image/')
          ? buildFileUrlById(r.id)
          : null,
      }));

      return { items, total };
    },

    // 
    myNotifications: async (
      _: any,
      args: { limit?: number; offset?: number },
      ctx: any
    ) => {
      const { author_id } = requireAuth(ctx);

      const limit = Number.isInteger(args.limit) ? Math.min(Math.max(args.limit!, 1), 100) : 20;
      const offset = Number.isInteger(args.offset) ? Math.min(Math.max(args.offset!, 0), 10_000) : 0;

      const { rows } = await query(
        `
        SELECT
          id,
          user_id,
          type,
          title,
          message,
          entity_type,
          entity_id,
          data,
          is_read,
          created_at
        FROM notifications
        WHERE user_id = $1
        ORDER BY created_at DESC
        LIMIT $2
        OFFSET $3
        `,
        [author_id, limit, offset]
      );

      return rows;
    },
    myUnreadNotificationCount: async (_: any, __: any, ctx: any) => {
      const { author_id } = requireAuth(ctx);

      const { rows } = await query(
        `
        SELECT COUNT(*)::int AS count
        FROM notifications
        WHERE user_id = $1
          AND is_read = FALSE
        `,
        [author_id]
      );

      return rows[0]?.count ?? 0;
    },
    comments: async (_: any, { post_id }: { post_id: string }) => {
      const { rows } = await query(
        `
        SELECT
          c.id,
          c.post_id,
          c.user_id,
          c.parent_id,
          c.content,
          c.created_at,
          c.updated_at,
          u.id   AS u_id,
          u.name AS u_name,
          u.avatar AS u_avatar
        FROM comments c
        JOIN users u ON c.user_id = u.id
        WHERE c.post_id = $1
        ORDER BY c.created_at ASC
        `,
        [post_id]
      );

      // สร้าง comment object พร้อม user + replies array
      const byId = new Map<string, any>();

      for (const r of rows) {
        const comment = {
          id: r.id,
          post_id: r.post_id,
          user_id: r.user_id,
          parent_id: r.parent_id,
          content: r.content,
          created_at: r.created_at ? new Date(r.created_at).toISOString() : null, // r.created_at,
          updated_at: r.updated_at ? new Date(r.updated_at).toISOString() : null, // r.updated_at,
          user: {
            id: r.u_id,
            name: r.u_name,
            avatar: r.u_avatar,
          },
          replies: [] as any[],
        };

        byId.set(comment.id, comment);
      }

      // ประกอบ tree: ใครมี parent_id ก็ใส่เข้า replies ของ parent
      const roots: any[] = [];

      for (const comment of byId.values()) {
        if (comment.parent_id && byId.has(comment.parent_id)) {
          const parent = byId.get(comment.parent_id);
          parent.replies.push(comment);
        } else {
          roots.push(comment);
        }
      }

      return roots;
    },
    globalSearch: async (_: any, { q }: { q: string }, ctx: any) => {
      const { author_id, scope, isAuthenticated } = requireAuth(ctx, {  optionalWeb: true, optionalAndroid: true });

      const term = (q || "").trim();
      if (!term) {
        return { posts: [], users: [], phones: [], bank_accounts: [] };
      }

      const like = buildLike(term);
      const useTrgm = term.length >= 3;

      // ============================
      // 1) POSTS (posts + title/detail_unaccent)
      // ============================
      const postsPromise = query(
        `
        SELECT
          s.id,
          s.title,
          s.snippet,
          s.created_at
        FROM (
          SELECT
            p.id,
            p.title,
            p.detail AS snippet,
            p.created_at,

            -- full-text rank (title A, detail C)
            ts_rank(
              tsvector_concat(
                setweight(to_tsvector('simple', coalesce(p.title_unaccent,  '')), 'A'),
                setweight(to_tsvector('simple', coalesce(p.detail_unaccent, '')), 'C')
              ),
              plainto_tsquery('simple', unaccent($1))
            ) AS ft_rank,

            -- trigram similarity
            GREATEST(
              similarity(coalesce(p.title_unaccent,  ''), unaccent($1)),
              similarity(coalesce(p.detail_unaccent, ''), unaccent($1))
            ) AS sim
          FROM posts p
          WHERE p.status = 'public' AND (
                tsvector_concat(
                  setweight(to_tsvector('simple', coalesce(p.title_unaccent,  '')), 'A'),
                  setweight(to_tsvector('simple', coalesce(p.detail_unaccent, '')), 'C')
                ) @@ plainto_tsquery('simple', unaccent($1))
             OR p.title_unaccent  ILIKE unaccent($2)
             OR p.detail_unaccent ILIKE unaccent($2)
             -- เผื่อ row เก่าที่ยังไม่ได้ backfill
             OR p.title  ILIKE $2
             OR p.detail ILIKE $2)
        ) AS s
        ORDER BY
          (s.ft_rank * 2.0 + s.sim * 5.0) DESC,
          s.created_at DESC
        LIMIT 20
        `,
        [term, like]
      );

      // ============================
      // 2) USERS (users + name/email_unaccent)
      // ============================
      const usersPromise = query(
        `
        SELECT
          s.id,
          s.name,
          s.email,
          s.phone,
          s.avatar
        FROM (
          SELECT
            u.id,
            u.name,
            u.email,
            u.phone,
            u.avatar,

            ts_rank(
              tsvector_concat(
                setweight(to_tsvector('simple', coalesce(u.name_unaccent,  '')), 'A'),
                setweight(to_tsvector('simple', coalesce(u.email_unaccent, '')), 'B')
              ),
              plainto_tsquery('simple', unaccent($1))
            ) AS ft_rank,

            GREATEST(
              similarity(coalesce(u.email_unaccent, ''), unaccent($1)),
              similarity(coalesce(u.phone,          ''), $1)
            ) AS sim
          FROM users u
          WHERE u.tenant_id IS NULL AND u.is_platform_admin = FALSE AND (
                tsvector_concat(
                  setweight(to_tsvector('simple', coalesce(u.name_unaccent,  '')), 'A'),
                  setweight(to_tsvector('simple', coalesce(u.email_unaccent, '')), 'B')
                ) @@ plainto_tsquery('simple', unaccent($1))
             OR u.name_unaccent  ILIKE unaccent($2)
             OR u.email_unaccent ILIKE unaccent($2)
             OR u.phone ILIKE $2
          )
        ) AS s
        ORDER BY
          (s.ft_rank * 2.5 + s.sim * 4.0) DESC
        LIMIT 20
        `,
        [term, like]
      );

      // ============================
      // 3) PHONES = post_tel_numbers
      // ============================

      const phonesSql = `
        SELECT
          array_agg(DISTINCT post_id::text) AS ids,
          tel                               AS phone,
          COUNT(*)                          AS report_count,
          MAX(created_at)                   AS last_report_at
        FROM post_tel_numbers
        WHERE
          ${useTrgm ? "tel % $1" : "tel ILIKE $1"}
        GROUP BY tel
        ORDER BY
          report_count   DESC,
          last_report_at DESC
        LIMIT 20
      `;

      const phonesParams = [useTrgm ? term : like];

      const phonesPromise = query(phonesSql, phonesParams);

      // ============================
      // 4) BANK ACCOUNTS = post_seller_accounts
      // ============================

      const banksSql = `
        SELECT
          array_agg(DISTINCT post_id::text) AS ids,
          bank_name,
          seller_account,
          COUNT(*)            AS report_count,
          MAX(created_at)     AS last_report_at
        FROM post_seller_accounts
        WHERE
          ${
            useTrgm
              ? "(account_unaccent % $1 OR bank_unaccent % $1)"
              : "(account_unaccent ILIKE $1 OR bank_unaccent ILIKE $1)"
          }
        GROUP BY bank_name, seller_account
        ORDER BY
          report_count   DESC,
          last_report_at DESC
        LIMIT 20
      `;

      const banksParams = [useTrgm ? term : like];

      const banksPromise = query(banksSql, banksParams);


      // run พร้อมกัน
      const [postsRes, usersRes, phonesRes, banksRes] = await Promise.all([
        postsPromise,
        usersPromise,
        phonesPromise,
        banksPromise,
      ]);

      const posts = postsRes.rows.map((row: any) => ({
        id: row.id,
        entity_id: row.id,
        title: row.title,
        snippet: row.snippet,
        created_at: row.created_at,
      }));

      const users = usersRes.rows.map((row: any) => ({
        id: row.id,
        entity_id: row.id,
        name: row.name,
        email: row.email,
        phone: row.phone,
        avatar: row.avatar,
      }));

      const phones = phonesRes.rows.map((row: any) => ({
        // id: row.id,
        // entity_id: row.id,

        id: row.ids?.[0] ?? row.phone,
        entity_id: row.ids?.[0] ?? row.phone,

        // รวม post_id ทั้งหมดที่มีเบอร์นี้
        ids: row.ids ?? [],
        phone: row.phone,
        report_count: row.report_count,
        last_report_at: row.last_report_at,
      }));

      const bank_accounts = banksRes.rows.map((row: any) => ({
        // id: row.id,
        // entity_id: row.id,
        id: row.ids?.[0] ?? row.bank_name,
        entity_id: row.ids?.[0] ?? row.bank_name,
        ids: row.ids ?? [],     
        bank_name: row.bank_name,
        account_no_masked: row.seller_account,
        report_count: row.report_count,
        last_report_at: row.last_report_at,
      }));

      return { posts, users, phones, bank_accounts };
    },
    scamPhonesSnapshot: async (
        _: any,
        { cursor, limit }: { cursor?: string | null; limit: number },
        ctx: any
      ) => {
      console.log("[Query] scamPhonesSnapshot");

      const since = cursor || "1970-01-01T00:00:00Z";

      const { rows } = await query(
        `
        SELECT *
        FROM scam_phones_summary
        WHERE updated_at > $1
        ORDER BY updated_at ASC
        LIMIT $2
        `,
        [since, limit]
      );

      const items = rows.map((r: any) => ({
        phone: r.phone,
        report_count: r.report_count,
        last_report_at: r.last_report_at,
        risk_level: r.risk_level,
        tags: [],
        updated_at: r.updated_at,
        is_deleted: r.is_deleted,   // 👈 ใช้จาก DB เลย
        post_ids: r.post_ids,
      }));

      const nextCursor =
        rows.length === limit ? rows[rows.length - 1].updated_at : null;

      return { cursor: nextCursor, items };
    },
    scamPhonesDelta: async (
      _: any,
      {
        cursor,
        limit,
        sinceVersion,
      }: { cursor?: string | null; limit: number; sinceVersion: string },
      ctx: any
    ) => {

      // เลือก source ก่อน: cursor > sinceVersion
      const rawSince = cursor || sinceVersion;

      // รองรับ 2 แบบ:
      // 1) ISO string เช่น "2025-11-28T03:20:00.000Z"
      // 2) epoch milliseconds เช่น "1763734660728"
      let sinceParam: string;

      if (/^\d+$/.test(rawSince)) {
        // เป็นตัวเลขล้วน → แปลว่า epoch (ms หรือ s)
        const num = Number(rawSince);
        // ถ้าใหญ่กว่า 1e12 นิด ๆ ส่วนใหญ่คือ ms → แปลงเป็นวินาทีให้ JS
        const ms = num > 1e12 ? num : num * 1000;
        sinceParam = new Date(ms).toISOString();
      } else {
        // สมมติว่าเป็น ISO อยู่แล้ว
        sinceParam = rawSince;
      }

      const { rows } = await query(
        `
        SELECT
          tel,
          COUNT(*)               AS report_count,
          MAX(created_at)        AS last_report_at,
          MAX(created_at)        AS updated_at,
          ARRAY_AGG(DISTINCT post_id) AS post_ids
        FROM post_tel_numbers
        WHERE created_at > $1
        GROUP BY tel
        ORDER BY updated_at ASC
        LIMIT $2
        `,
        [sinceParam, limit]
      );

      const items = rows.map((r: any) => ({
        phone: r.tel,
        report_count: Number(r.report_count),
        last_report_at: r.last_report_at,
        risk_level: calcRisk(Number(r.report_count)),
        tags: [],
        updated_at: r.updated_at,
        is_deleted: false,
        post_ids: r.post_ids,
      }));

      // cursor หน้าใหม่ ส่งกลับเป็น ISO (string)
      const nextCursor =
        rows.length === limit && rows.length > 0
          ? rows[rows.length - 1].updated_at
          : null;

      return {
        cursor: nextCursor,
        items,
      };
    },
    searchScamPhones: async (_: any, { q, limit }: any, ctx: any) => {
      // const auth = requireAuth(ctx);
      // if (!auth.isAuthenticated) throw new Error("Unauthenticated");

      const term = normalizePhone(q) || String(q || "").trim();
      const lim = Math.max(1, Math.min(Number(limit || 30), 50));

      // ✅ เลือกเฉพาะคอลัมน์ที่ "มีจริง" ใน scam_phones_summary
      const { rows } = await query(
        `
        SELECT
          phone,
          report_count,
          last_report_at,
          risk_level,
          updated_at
        FROM scam_phones_summary
        WHERE phone ILIKE $1
        ORDER BY report_count DESC, last_report_at DESC NULLS LAST
        LIMIT $2
        `,
        [`%${term}%`, lim]
      );

      // ✅ เติม fields ที่ schema ต้องการ แต่ DB ไม่มี
      return rows.map((r: any) => ({
        phone: r.phone,
        report_count: Number(r.report_count || 0),
        last_report_at: r.last_report_at ? new Date(r.last_report_at).toISOString() : null,
        risk_level: Number(r.risk_level || 0),
        tags: [],            // <<<<<< สำคัญ
        is_deleted: false,   // <<<<<< สำคัญ (ถ้าไม่มีใน DB)
        post_ids: [],        // <<<<<< สำคัญ
        ctx: null,           // <<<<<< สำคัญ
        updated_at: r.updated_at ? new Date(r.updated_at).toISOString() : new Date().toISOString(),
      }));
    },
    searchBankAccounts: async (
      _: any,
      { q, limit = 20 }: { q: string; limit: number },
      ctx: any
    ) => {

      const term = String(q || "").trim();
      if (!term) return [];

      const safeLimit = Math.min(Math.max(limit || 20, 1), 50);
      const qNorm = normalizeAccountNo(term);


      const mapRow = async (r: any) => {
        const masked = maskAccount(r.account_no || r.account_norm);
        const postMeta = await getBankPostMeta(r.bank_name, r.account_norm);

        const lastReportISO = r.last_report_at
          ? new Date(r.last_report_at).toISOString()
          : null;

        const updatedISO = r.updated_at
          ? new Date(r.updated_at).toISOString()
          : lastReportISO;

        return {
          id: `${r.bank_name}:${r.account_norm}`,
          entity_id: `${r.bank_name}:${r.account_norm}`,
          ids: [],

          bank_name: r.bank_name,
          account_no_masked: masked,
          report_count: Number(r.report_count || 0),
          last_report_at: lastReportISO,

          // ✅ client fields
          account: String(r.account_norm || r.account_no || ""),
          risk_level:
            r.risk_level != null
              ? Number(r.risk_level)
              : calcRisk(Number(r.report_count || 0)),
          tags: [],
          updated_at: updatedISO,

          // ✅ ไม่มีคอลัมน์ใน DB ก็คืน default ไปเลย
          is_deleted: false,
          post_ids: postMeta.post_ids,
          post_count: postMeta.post_count,
          latest_post_id: postMeta.latest_post_id,
          ctx: null,
        };
      };

      // -------------------------
      // case 1) query เป็นเลข -> exact + prefix
      // -------------------------
      if (qNorm.length > 0) {
        const { rows } = await query(
          `
          SELECT
            bank_name,
            account_norm,
            account_no,
            report_count,
            last_report_at,
            risk_level,
            updated_at
          FROM scam_bank_accounts_summary
          WHERE
                account_norm = $1
            OR  account_norm LIKE ($1 || '%')
          ORDER BY
            CASE WHEN account_norm = $1 THEN 0 ELSE 1 END,
            report_count DESC,
            last_report_at DESC NULLS LAST
          LIMIT $2
          `,
          [qNorm, safeLimit]
        );

        return Promise.all(rows.map(mapRow));
      }

      // -------------------------
      // case 2) ไม่ใช่เลข -> bank_name prefix
      // -------------------------
      const likePrefix = `${term}%`;

      const { rows } = await query(
        `
        SELECT
          bank_name,
          account_norm,
          account_no,
          report_count,
          last_report_at,
          risk_level,
          updated_at
        FROM scam_bank_accounts_summary
        WHERE bank_name ILIKE $1
        ORDER BY report_count DESC, last_report_at DESC NULLS LAST
        LIMIT $2
        `,
        [likePrefix, safeLimit]
      );

      return Promise.all(rows.map(mapRow));
    },
    bankDetail: async (_: any, { bankCode, accountNo }: { bankCode: string; accountNo: string }, ctx: any) => {
      const auth = requireAuth(ctx, { optionalWeb: true, optionalAndroid: true });
      const userId = auth.isAuthenticated && auth.author_id ? String(auth.author_id) : null;
      const bankName = String(bankCode || "").trim() || "UNKNOWN";
      const accountNorm = normalizeBankAccount(accountNo);
      if (!accountNorm) {
        throw new GraphQLError("Invalid account");
      }

      const postMeta = await getBankPostMeta(bankName, accountNorm);
      const { rows } = await query(
        `
        SELECT
          bank_name,
          account_no,
          account_norm,
          report_count,
          last_report_at,
          risk_level,
          updated_at
        FROM scam_bank_accounts_summary
        WHERE bank_name = $1 AND account_norm = $2
        LIMIT 1
        `,
        [bankName, accountNorm]
      );

      const summary = rows[0] || {
        bank_name: bankName,
        account_no: accountNorm,
        account_norm: accountNorm,
        report_count: 0,
        last_report_at: null,
        risk_level: 0,
        updated_at: new Date().toISOString(),
      };

      let isReported = false;
      if (userId) {
        const reportRes = await query(
          `
          SELECT 1
          FROM scam_bank_account_reports
          WHERE user_id = $1::uuid
            AND bank_name = $2
            AND account_norm = $3
          LIMIT 1
          `,
          [userId, bankName, accountNorm]
        );
        isReported = reportRes.rows.length > 0;
      }

      return {
        bank_code: bankName,
        bank_name: String(summary.bank_name || bankName),
        account: accountNorm,
        report_count: Number(summary.report_count || 0),
        last_report_at: summary.last_report_at ? toIso(summary.last_report_at) : null,
        risk_level: Number(summary.risk_level || 0),
        updated_at: toIso(summary.updated_at),
        post_count: postMeta.post_count,
        latest_post_id: postMeta.latest_post_id,
        post_ids: postMeta.post_ids,
        is_reported: isReported,
        tags: [],
      };
    },
    relatedPostsByBank: async (_: any, { bankCode, accountNo, sort }: { bankCode: string; accountNo: string; sort?: RelatedPostsSort }, _ctx: any) => {
      return listRelatedPostIdsByBank(bankCode, accountNo, sort);
    },
    searchScamBankAccounts: async (_: any, { q, limit }: { q: string; limit: number }, ctx: any) => {
      const queryMap = resolvers.Query as unknown as Record<string, unknown>;
      const fn = queryMap.searchBankAccounts as
        | ((root: unknown, args: { q: string; limit: number }, ctx: unknown) => unknown)
        | undefined;

      if (!fn) {
        throw new Error("searchBankAccounts resolver not available");
      }

      return fn(_, { q, limit }, ctx);
    },
    myReportedPhones: async (
      _: any,
      { limit, offset }: { limit: number; offset: number },
      ctx: any
    ) => {
      const auth = requireAuth(ctx);
      if (!auth.isAuthenticated || !auth.author_id) {
        throw new GraphQLError("Unauthenticated");
      }

      const userId = String(auth.author_id);
      const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
      const safeOffset = Math.max(Number(offset) || 0, 0);

      const { rows } = await query(
        `
        SELECT
          r.phone,
          r.phone_normalized,
          r.category,
          r.note,
          r.created_at,
          s.updated_at,
          COALESCE(s.report_count, 0) AS report_count,
          COALESCE(s.risk_level, 0) AS risk_level
        FROM scam_phone_reports r
        LEFT JOIN scam_phones_summary s
          ON s.phone = r.phone_normalized
        WHERE r.user_id = $1::uuid
        ORDER BY r.created_at DESC
        LIMIT $2 OFFSET $3
        `,
        [userId, safeLimit, safeOffset]
      );

      return (rows || []).map((row: any) => ({
        phone: String(row.phone || row.phone_normalized || ""),
        created_at: toIso(row.created_at),
        updated_at: toIso(row.updated_at, row.created_at),
        report_count: Number(row.report_count || 0),
        risk_level: Number(row.risk_level || 0),

        // ✅ DB ไม่มี tags ใน summary -> ให้ default เป็น []
        tags: [],

        // ✅ category ใน DB เป็น text -> ให้ normalize เป็น enum ที่ GraphQL รู้จัก
        category: (() => {
          const c = String(row.category || "").toUpperCase();
          if (["SPAM", "SCAM", "SALES", "HARASS", "OTHER"].includes(c)) return c;
          return "OTHER";
        })(),

        note: row.note ?? null,

        // ✅ DB ไม่มี post_id ใน reports -> ให้ null
        post_id: null,
      }));
    },

    myReportedPhoneKeys: async (_: any, _args: any, ctx: any) => {
      const auth = requireAuth(ctx);
      if (!auth.isAuthenticated || !auth.author_id) {
        throw new GraphQLError("Unauthenticated");
      }

      const userId = String(auth.author_id);
      const { rows } = await query(
        `
        SELECT DISTINCT r.phone_normalized
        FROM scam_phone_reports r
        WHERE r.user_id = $1::uuid
        ORDER BY r.phone_normalized ASC
        `,
        [userId]
      );

      return (rows || [])
        .map((r: any) => String(r.phone_normalized || "").trim())
        .filter(Boolean);
    },
    myReportedBankAccounts: async (
        _: any,
        { limit, offset }: { limit: number; offset: number },
        ctx: any
      ) => {
      const auth = requireAuth(ctx);
      if (!auth?.isAuthenticated || !auth?.author_id) {
        throw new GraphQLError("Unauthenticated");
      }

      const userId = String(auth.author_id);
      const safeLimit = Math.min(Math.max(Number(limit) || 1, 1), 200);
      const safeOffset = Math.max(Number(offset) || 0, 0);

      // ✅ IMPORTANT: ตารางคุณชื่อ scam_bank_account_reports + scam_bank_accounts_summary
      // ✅ IMPORTANT: reports มี account_norm / created_at / note
      // ✅ IMPORTANT: summary มี report_count / risk_level / updated_at / last_report_at
      const { rows } = await query(
        `
        SELECT
          r.bank_name,
          r.account_no,
          r.account_norm,
          r.note,
          r.created_at,
          s.updated_at AS summary_updated_at,
          COALESCE(s.report_count, 0) AS report_count,
          COALESCE(s.risk_level, 0) AS risk_level
        FROM scam_bank_account_reports r
        LEFT JOIN scam_bank_accounts_summary s
          ON s.bank_name = r.bank_name
         AND s.account_norm = r.account_norm
        WHERE r.user_id = $1::uuid
        ORDER BY r.created_at DESC
        LIMIT $2 OFFSET $3
        `,
        [userId, safeLimit, safeOffset]
      );

      return rows.map((r: any) => {
        const acc = normalizeBankAccount(r.account_no || r.account_norm || "");
        const bankName = String(r.bank_name || "UNKNOWN");
        const createdAt = toIso(r.created_at) || new Date().toISOString();
        const updatedAt = toIso(r.summary_updated_at) || createdAt;

        return {
          account: acc,
          bank_name: bankName,
          created_at: createdAt,
          updated_at: updatedAt,
          report_count: Number(r.report_count || 0),
          risk_level: Number(r.risk_level || 0),

          // DB ไม่มี tags ใน summary ตามรูป
          tags: [],

          // DB ไม่มี category/post_id ใน reports ตามรูป
          category: null,
          post_id: null,

          note: r.note ?? null,
        };
      });
    },

    myReportedBankAccountKeys: async (_: any, _args: any, ctx: any) => {
      const auth = requireAuth(ctx);
      if (!auth?.isAuthenticated || !auth?.author_id) {
        throw new GraphQLError("Unauthenticated");
      }

      const userId = String(auth.author_id);
      const { rows } = await query(
        `
        SELECT DISTINCT r.account_norm
        FROM scam_bank_account_reports r
        WHERE r.user_id = $1::uuid
        ORDER BY r.account_norm ASC
        `,
        [userId]
      );

      return (rows || [])
        .map((r: any) => normalizeBankAccount(r.account_norm || ""))
        .filter(Boolean);
    },
    ...phoneResolvers.Query,
    ...contactSpamResolvers.Query,
    ...bmsOrdersResolvers.Query,
    ...bmsProductsResolvers.Query,
    ...bmsCustomersResolvers.Query,
    ...bmsDashboardResolvers.Query,
    ...bmsAiQualityResolvers.Query,
    ...bmsChannelsResolvers.Query,
    ...bmsAiConfigResolvers.Query,
    ...bmsAiRequestHistoryResolvers.Query,
    ...bmsSqlConsoleResolvers.Query,
    ...bmsStoreProfileResolvers.Query,
    ...bmsStockCapabilityResolvers.Query,
    ...bmsRevisionsResolvers.Query,
    ...bmsCouponsResolvers.Query,
    ...bmsProductPriceTiersResolvers.Query,
    ...bmsProductPromotionsResolvers.Query,
    ...bmsTaxReportsResolvers.Query,
    ...bmsExpenseDocumentsResolvers.Query,
    ...bmsBankReconciliationResolvers.Query,
    ...bmsMembershipResolvers.Query,
    ...bmsPosResolvers.Query,
    ...bmsPosDeviceResolvers.Query,
    ...bmsMobileOperationsResolvers.Query,
    ...bmsRestaurantFloorAdminResolvers.Query,
    ...bmsArResolvers.Query,
    ...bmsReportScheduleResolvers.Query,
    ...bmsFollowupsResolvers.Query,
    ...bmsRetentionCampaignResolvers.Query,
    ...bmsPharmacyResolvers.Query,
    ...bmsMailLogResolvers.Query,
    ...bmsSaasResolvers.Query,
    ...bmsPurchaseResolvers.Query,
    ...bmsBranchRequisitionsResolvers.Query,
    ...bmsPaymentsResolvers.Query,
    ...bmsShippingResolvers.Query,
    ...bmsInboxResolvers.Query,
    ...bmsReportsResolvers.Query,
    ...bmsSalesEvidenceResolvers.Query,
    ...bmsOperatingCostResolvers.Query,
    ...bmsCostAllocationResolvers.Query,
    ...bmsNetProfitResolvers.Query,
    ...bmsRestaurantCostingResolvers.Query,
    ...bmsRestaurantPricePlanResolvers.Query,
    ...bmsRestaurantMenuPlanResolvers.Query,
    ...bmsRestaurantLaunchPlanResolvers.Query,
    ...bmsBuffetResolvers.Query,
    ...bmsPayrollResolvers.Query,
    ...bmsReportEngineResolvers.Query,
    ...bmsBoardGameAnalyticsResolvers.Query,
    ...bmsCustomer360Resolvers.Query,
    ...bmsRestockSubscriptionsResolvers.Query,
    ...bmsMasterDataResolvers.Query,
  },
  Mutation: {
    ...bmsRestaurantLaunchPlanResolvers.Mutation,
    ...bmsBuffetResolvers.Mutation,
    ...bmsPayrollResolvers.Mutation,
    ...bmsRestaurantCostingResolvers.Mutation,
    ...bmsExpenseDocumentsResolvers.Mutation,
    ...bmsBankReconciliationResolvers.Mutation,
    ...bmsOperatingCostResolvers.Mutation,
    ...bmsCostAllocationResolvers.Mutation,
    login: async (_: any, { input }: { input: { email?: string; username?: string; password: string } }, ctx: any) => {
      
      console.log("[login]");
      const { email, username, password } = input || {};
      if (!password || (!email && !username)) {
        throw new Error("Email/Username and password are required");
      }

      const identifier = email ? normalizeEmail(email) : normalizeUsername(username);
      if (!identifier) return { ok: false, message: "Invalid credentials" };
      await enforceAuthRateLimit(ctx, "login", identifier, 10, 60, 15 * 60_000);
      const { rows } = await query(
        `
        SELECT id, tenant_id, name, username, email, role, avatar, phone, password_hash, is_email_verified
        FROM users
        WHERE ${email ? "lower(btrim(email))" : "lower(btrim(username))"} = $1
        LIMIT 1
        `,
        [identifier]
      );

      const user = rows[0];
      if (!(await passwordMatches(password, user))) {
        await recordDeniedLogin("LEGACY_SESSION", user);
        // ป้องกันการเดารหัส/บัญชี โดยไม่บอกว่า email หรือ password ผิด
        return { ok: false, message: "Invalid credentials" };
      }
      if (user.is_email_verified === false) {
        await recordDeniedLogin("LEGACY_SESSION", user, "EMAIL_UNVERIFIED");
        return { ok: false, message: "Please verify your email before signing in" };
      }

      // // สร้าง token อย่างง่าย (ควรเปลี่ยนเป็น JWT/Session จริงในงานจริง)
      // const token = crypto.randomBytes(24).toString("base64url");

      // // ถ้าต้องการเก็บ session/token ใน DB ให้สร้างตาราง sessions แล้ว INSERT ที่นี่
      // // await query(`INSERT INTO sessions(user_id, token, expired_at) VALUES ($1,$2,NOW() + interval '7 days')`, [user.id, token]);

      // // ถ้าใช้ Next.js API route สามารถตั้ง cookie httpOnly ที่ layer ของ API ได้
      // // ctx.res?.setHeader("Set-Cookie", `token=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=604800`);


      // สร้าง token ใหม่
      const token = crypto.randomBytes(32).toString("base64url");
      const ttlDays = TOKEN_TTL_DAYS;
      const ua = ctx?.req?.headers?.get?.("user-agent") || null;
      const ip =
        (ctx?.req?.headers?.get?.("x-forwarded-for") || "").split(",")[0].trim() ||
        ctx?.req?.ip ||
        null;

      // (ทางเลือก) ยกเลิก session เดิมของผู้ใช้ (ให้มี 1 session ต่อคน)
      // await query(`DELETE FROM sessions WHERE user_id=$1`, [user.id]);

      // Session and its login evidence commit together.
      const sessionClient = await getClient();
      try {
        await sessionClient.query("BEGIN");
        await sessionClient.query(
          `INSERT INTO sessions (token, user_id, user_agent, ip, expired_at)
           VALUES ($1, $2, $3, $4, NOW() + ($5 || ' days')::interval)`,
          [token, user.id, ua, ip, String(ttlDays)]
        );
        await insertSecurityEventInTx(sessionClient, {
          tenantId: user.tenant_id ?? null, actorUserId: String(user.id),
          event: "auth.login", outcome: "SUCCESS", source: "LEGACY_SESSION",
          sessionId: token,
        });
        await sessionClient.query("COMMIT");
      } catch (error) {
        await sessionClient.query("ROLLBACK").catch(() => undefined);
        throw error;
      } finally {
        sessionClient.release();
      }

      // (ทางเลือกแนะนำ) ตั้ง httpOnly cookie ที่ชั้น Route/Handler
      // ctx.res?.setHeader("Set-Cookie", `token=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${ttlDays*86400}`);


      return {
        ok: true,
        message: "Login success",
        token,
        user,
      };
    },
    loginUser: async (_: any, { input }: { input: { email?: string; username?: string; password: string } }, ctx: any) => {
      const { email, username, password } = input || {};
      if (!password || (!email && !username)) {
        throw new Error("Email/Username and password are required");
      }

      const emailNorm = email ? normalizeEmail(email) : null;
      const usernameNorm = username ? normalizeUsername(username) : null;
      if (!(emailNorm || usernameNorm)) throw new Error("Invalid credentials");
      await enforceAuthRateLimit(ctx, "login", emailNorm || usernameNorm || "", 10, 60, 15 * 60_000);

      const { rows } = emailNorm
        ? await query("SELECT * FROM users WHERE lower(btrim(email))=$1 LIMIT 1", [emailNorm])
        : await query("SELECT * FROM users WHERE lower(btrim(username))=$1 LIMIT 1", [usernameNorm]);
      const user = rows[0];

      const valid = await passwordMatches(password, user);
      if (!valid) {
        await recordDeniedLogin("USER_PASSWORD", user);
        throw new Error("Invalid credentials");
      }
      if (user.is_email_verified === false) {
        await recordDeniedLogin("USER_PASSWORD", user, "EMAIL_UNVERIFIED");
        throw new Error("Please verify your email before signing in");
      }

      const token = jwt.sign(
        { id: user.id, email: user.email, role: user.role },
        jwtSecret(),
        { expiresIn: "7d" }
      );

      await recordSecurityEvent({
        tenantId: user.tenant_id ?? null, actorUserId: String(user.id),
        event: "auth.login", outcome: "SUCCESS", source: "USER_PASSWORD",
      });
      (await cookies()).set(USER_COOKIE, token, { httpOnly: true, secure: secureSessionCookie(), sameSite: "lax", path: "/" });
      return {
        ok: true,
        message: "Login success",
        token,
        user,
      };
    },
    loginWithSocial: async (_: any, { input }: any, ctx: any) => {
      const { provider, accessToken } = input;
      const socialAttemptHash = crypto.createHash("sha256").update(String(accessToken || "")).digest("hex");
      await enforceAuthRateLimit(
        ctx,
        "social",
        `${String(provider || "unknown")}:${socialAttemptHash}`,
        10,
        60,
        15 * 60_000
      );
      const normalizedProvider = await assertSocialAuthAvailable(provider, "PUBLIC_LOGIN");
      const socialData = await verifySocialIdentity(normalizedProvider, accessToken);

      if (!socialData) {
        await recordDeniedLogin("USER_SOCIAL", null, "TOKEN_INVALID");
        throw new GraphQLError("Social token invalid");
      }
      if (socialData.email_verified !== true) {
        await recordDeniedLogin("USER_SOCIAL", null, "EMAIL_UNVERIFIED");
        throw new GraphQLError("Social account email is not verified");
      }

      const emailResult = validateEmail(socialData.email);
      if (!emailResult.ok) throw new GraphQLError("Social account did not provide a valid email");
      const emailNorm = emailResult.value;

      let user = await findAndLinkSocialUser(socialData, emailNorm);

      if (!user) {
        const randomPassword = crypto.randomBytes(16).toString("hex");

        const { rows: newUser } = await query(
          `
          INSERT INTO users (name, username, email, avatar, role, password_hash, provider, provider_id, is_email_verified)
          VALUES ($1,NULL,$2,$3,'Subscriber', crypt($4, gen_salt('bf')),$5,$6,TRUE)
          ON CONFLICT DO NOTHING
          RETURNING *
        `,
          [socialData.name, emailNorm, socialData.picture, randomPassword, socialData.provider, socialData.provider_id]
        );

        user = newUser[0];
        if (!user) {
          user = await findAndLinkSocialUser(socialData, emailNorm);
        }
      }

      if (!user) throw new GraphQLError("Unable to create social account");

      const token = jwt.sign(
        { id: user.id, email: user.email, role: user.role },
        jwtSecret(),
        { expiresIn: "7d" }
      );

      await recordSecurityEvent({
        tenantId: user.tenant_id ?? null, actorUserId: String(user.id),
        event: "auth.login", outcome: "SUCCESS", source: "USER_SOCIAL",
      });
      (await cookies()).set(USER_COOKIE, token, { httpOnly: true, secure: secureSessionCookie(), sameSite: "lax", path: "/" });

      return {
        ok: true,
        message: "Login success",
        token,
        user,
      };
    },
    loginAdmin: async (_: any, { input }: { input: { email?: string; username?: string; password: string } }, ctx: any) => {
      const { email, username, password } = input || {};
      if (!password || (!email && !username)) {
        throw new Error("Email/Username and password are required");
      }

      const identifier = email ? normalizeEmail(email) : normalizeUsername(username);
      if (!identifier) throw new Error("Invalid credentials");
      await enforceAuthRateLimit(ctx, "admin-login", identifier, 10, 60, 15 * 60_000);
      const { rows } = await query<any>(
        `SELECT u.*, t.active AS tenant_active
           FROM users u
           LEFT JOIN bms_tenants t ON t.id = u.tenant_id
          WHERE lower(btrim(u.email)) = $1 OR lower(btrim(u.username)) = $1
          LIMIT 1`,
        [identifier]
      );
      const user = rows[0];

      if (!(await passwordMatches(password, user))) {
        await recordDeniedLogin("ADMIN_PASSWORD", user);
        throw new Error("Invalid credentials");
      }
      // บัญชีเฉพาะหน้าร้าน (7.92): ยืนยันตัวตนด้วย PIN ที่เครื่องขายเท่านั้น
      // ปฏิเสธที่นี่ ไม่ใช่แค่ไม่ให้สิทธิ์ — แคชเชียร์ที่รู้รหัสผ่านตัวเองต้องเข้า
      // หลังบ้านไม่ได้เลย ไม่ใช่เข้าได้แต่เห็นหน้าว่าง
      if (user.pos_only === true) {
        await recordDeniedLogin("ADMIN_PASSWORD", user, "POS_ONLY");
        throw new Error("บัญชีนี้ใช้ได้เฉพาะที่เครื่องขายหน้าร้าน (เข้าด้วย PIN ที่เครื่อง)");
      }
      if (!user.is_platform_admin && (!user.tenant_id || String(user.role).toLowerCase() === "subscriber")) {
        await recordDeniedLogin("ADMIN_PASSWORD", user, "ACCOUNT_INELIGIBLE");
        throw new Error("Invalid credentials");
      }
      if (user.is_email_verified === false) {
        await recordDeniedLogin("ADMIN_PASSWORD", user, "EMAIL_UNVERIFIED");
        throw new Error("Please verify your email before signing in");
      }
      if (user.tenant_id && user.tenant_active === false) {
        await recordDeniedLogin("ADMIN_PASSWORD", user, "TENANT_INACTIVE");
        throw new Error("Shop is not active");
      }

      const token = await issueAdminSession(user, "ADMIN_PASSWORD");

      // best-effort — พลาดตรงนี้ต้องไม่ทำให้ login ล้มเหลว (แค่แสดง last login ไม่ได้)
      query("UPDATE users SET last_login_at = now() WHERE id = $1", [user.id]).catch((err) => {
        console.error("[loginAdmin] update last_login_at failed:", sanitizeLogValue(err));
      });

      return {
        ok: true,
        message: "Login success",
        token,
        user,
      };
    },
    loginAdminWithSocial: async (_: any, { input }: any, ctx: any) => {
      const { provider, accessToken } = input || {};
      const socialAttemptHash = crypto.createHash("sha256").update(String(accessToken || "")).digest("hex");
      await enforceAuthRateLimit(
        ctx,
        "admin-social",
        `${String(provider || "unknown")}:${socialAttemptHash}`,
        10,
        60,
        15 * 60_000
      );
      const normalizedProvider = await assertSocialAuthAvailable(provider, "ADMIN_LOGIN");

      const socialData = await verifySocialIdentity(normalizedProvider, accessToken);
      if (!socialData?.email_verified) {
        await recordDeniedLogin("ADMIN_SOCIAL", null, "TOKEN_INVALID");
        throw new GraphQLError("Social token invalid");
      }
      const emailResult = validateEmail(socialData.email);
      if (!emailResult.ok) {
        throw new GraphQLError("Social account did not provide a valid email");
      }
      const emailNorm = emailResult.value;

      const user = await findAndLinkSocialUser(socialData, emailNorm);

      if (!user) {
        throw new Error("Invalid credentials");
      }
      if (user.pos_only === true) {
        await recordDeniedLogin("ADMIN_SOCIAL", user, "POS_ONLY");
        throw new Error("บัญชีนี้ใช้ได้เฉพาะที่เครื่องขายหน้าร้าน (เข้าด้วย PIN ที่เครื่อง)");
      }
      if (!user.is_platform_admin && (!user.tenant_id || String(user.role).toLowerCase() === "subscriber")) {
        await recordDeniedLogin("ADMIN_SOCIAL", user, "ACCOUNT_INELIGIBLE");
        throw new Error("Invalid credentials");
      }
      if (user.is_email_verified === false) {
        await recordDeniedLogin("ADMIN_SOCIAL", user, "EMAIL_UNVERIFIED");
        throw new Error("Please verify your email before signing in");
      }
      if (user.tenant_id && user.tenant_active === false) {
        await recordDeniedLogin("ADMIN_SOCIAL", user, "TENANT_INACTIVE");
        throw new Error("Shop is not active");
      }

      const token = await issueAdminSession(user, "ADMIN_SOCIAL");

      query("UPDATE users SET last_login_at = now() WHERE id = $1", [user.id]).catch((err) => {
        console.error("[loginAdminWithSocial] update last_login_at failed:", sanitizeLogValue(err));
      });

      return {
        ok: true,
        message: "Login success",
        token,
        user,
      };
    },
    loginMobile: async (_: any, { email, password }: { email: string; password: string }, ctx: any) => {
      const emailNorm = normalizeEmail(email);
      if (!emailNorm || !password) throw new Error("Invalid credentials");
      await enforceAuthRateLimit(ctx, "mobile-login", emailNorm, 10, 60, 15 * 60_000);
      const { rows } = await query(
        `SELECT * FROM users WHERE lower(btrim(email)) = $1 LIMIT 1`,
        [emailNorm]
      );
      const user = rows[0];
      if (!(await passwordMatches(password, user))) {
        await recordDeniedLogin("MOBILE_PASSWORD", user);
        throw new Error("Invalid credentials");
      }
      if (user.is_email_verified === false) {
        await recordDeniedLogin("MOBILE_PASSWORD", user, "EMAIL_UNVERIFIED");
        throw new Error("Please verify your email before signing in");
      }
      const token = jwt.sign(
        { id: user.id, email: user.email, role: user.role },
        jwtSecret(),
        { expiresIn: "7d" }
      );
      await recordSecurityEvent({
        tenantId: user.tenant_id ?? null, actorUserId: String(user.id),
        event: "auth.login", outcome: "SUCCESS", source: "MOBILE_PASSWORD",
      });
      return { ok: true, message: "Login success", token, user };
    },
    registerUser: async(_: any, { input }: any, ctx: any) => {
      const { username, email, phone, password, agree } = input;
      if (!agree) throw new Error('Please accept terms');
      const usernameResult = validateUsername(username);
      if (!usernameResult.ok) throw new Error(`Invalid username (${usernameResult.code.toLowerCase()})`);
      const emailResult = validateEmail(email);
      if (!emailResult.ok) throw new Error("Invalid email");
      const passwordResult = validateNewPassword(password);
      if (!passwordResult.ok) throw new Error(`Invalid password (${passwordResult.code.toLowerCase()})`);

      const usernameNorm = usernameResult.value;
      const emailNorm = emailResult.value;
      await enforceAuthRateLimit(ctx, "register", emailNorm, 3, 10, 60 * 60_000);
      const phoneNorm = phone == null || String(phone).trim() === "" ? null : String(phone).trim();
      if (phoneNorm && (phoneNorm.length > 30 || !/^[0-9+\-\s()]+$/.test(phoneNorm))) {
        throw new Error("Invalid phone");
      }
      const duplicate = await query<{ email_taken: boolean; username_taken: boolean }>(
        `SELECT
           EXISTS(SELECT 1 FROM users WHERE lower(btrim(email)) = $1) AS email_taken,
           EXISTS(SELECT 1 FROM users WHERE lower(btrim(username)) = $2) AS username_taken`,
        [emailNorm, usernameNorm]
      );
      if (duplicate.rows[0]?.email_taken) throw new Error('Email already registered');
      if (duplicate.rows[0]?.username_taken) throw new Error('Username already registered');

      const password_hash = await bcrypt.hash(passwordResult.value, 10);
      let u: any;
      try {
        const inserted = await query(
          `INSERT INTO users(name, username, email, phone, role, password_hash, is_email_verified)
          VALUES($1,$2,$3,$4,'Subscriber',$5,FALSE) RETURNING id, name, username, email, role`,
          [usernameNorm, usernameNorm, emailNorm, phoneNorm, password_hash]
        );
        u = inserted.rows[0];
      } catch (error: any) {
        if (error?.code !== "23505") throw error;
        const constraint = String(error?.constraint ?? "");
        if (constraint.includes("username")) throw new Error('Username already registered');
        throw new Error('Email already registered');
      }

      const cleanupUnverifiedRegistration = async () => {
        await query(
          `DELETE FROM users
            WHERE id = $1 AND email = $2 AND username = $3 AND is_email_verified = FALSE`,
          [u.id, emailNorm, usernameNorm]
        );
      };

      /* =========================
        CREATE VERIFY TOKEN
      ========================= */
      const rawToken = generateRawToken();        // ส่งให้ user
      const tokenHash = sha256Hex(rawToken);         // เก็บใน DB
      const expiryMinutes = 30;

      try {
        await query(
          `INSERT INTO email_verify_tokens(user_id, token_hash, expires_at)
          VALUES ($1, $2, now() + interval '${expiryMinutes} minutes')`,
          [u.id, tokenHash]
        );
      } catch (tokenError) {
        await cleanupUnverifiedRegistration().catch((cleanupError) => {
          console.error("[registerUser] cleanup after verification-token failure failed:", sanitizeLogValue(cleanupError));
        });
        throw tokenError;
      }

      const verify_url =`${process.env.NEXT_PUBLIC_BASE_URL}/verify-email?token=${rawToken}`;

      /* =========================
        SEND EMAIL (template)
      ========================= */
      const locale = "en";
      const tpl = await getLatestEmailTemplate("auth.verify", locale);

      const rendered = renderEmailTemplate(tpl, {
        ...baseData(locale),
        user_name: u?.name ?? u?.username ?? emailNorm,
        verify_url,
        expiry_minutes: expiryMinutes,
      });

      try {
        await sendEmail(
          {
            to: emailNorm,
            subject: rendered.subject,
            html: rendered.html,
            text: rendered.text,
          },
          { category: "auth", triggeredBy: "resolvers:registerUser" }
        );
      } catch (mailError) {
        // Do not leave a newly-created, unusable account that makes the retry look like a duplicate.
        await cleanupUnverifiedRegistration().catch((cleanupError) => {
          console.error("[registerUser] cleanup after verification-email failure failed:", sanitizeLogValue(cleanupError));
        });
        throw mailError;
      }

      // sendMail

      /* =========================
        CREATE ADMIN CHAT
        สร้าง chat กับ admin อัตโนมัติ — ลบไม่ได้
      ========================= */
      try {
        const { rows: [admin] } = await query(
          `SELECT id FROM users WHERE role = 'Administrator' ORDER BY created_at ASC LIMIT 1`
        );
        if (admin) {
          const [a, b] = [u.id, admin.id].sort();
          const directKey = `${a}:${b}`;
          await query(
            `INSERT INTO chats (name, is_group, created_by, direct_key, is_undeletable)
             VALUES (NULL, false, $1, $2, true)
             ON CONFLICT (direct_key) DO NOTHING`,
            [admin.id, directKey]
          );
          const { rows: [chat] } = await query(
            `SELECT id FROM chats WHERE direct_key = $1`, [directKey]
          );
          if (chat) {
            await query(
              `INSERT INTO chat_members (chat_id, user_id)
               VALUES ($1, $2), ($1, $3)
               ON CONFLICT DO NOTHING`,
              [chat.id, u.id, admin.id]
            );
          }
        }
      } catch (e) {
        // ไม่ throw — การสมัครสำเร็จแม้สร้าง chat ไม่ได้
        console.error('[registerUser] failed to create admin chat', sanitizeLogValue(e));
      }

      return true;
    },
    requestPasswordReset: async (_: any, { email }: { email: string }, ctx: any) => {
      const emailResult = validateEmail(email);
      if (!emailResult.ok) return true;
      const emailNorm = emailResult.value;
      await enforceAuthRateLimit(ctx, "password-reset", emailNorm, 3, 20, 60 * 60_000);
      // 1) หา user จากอีเมล (อย่า leak ว่ามี/ไม่มี)
      const { rows } = await query(
        `SELECT id, email, name, language FROM users WHERE lower(btrim(email)) = $1 LIMIT 1`,
        [emailNorm]
      );

      if (rows.length === 0) {
        return true; // กัน enumeration
      }

      const user = rows[0];

      // 2) สร้าง token + insert (ของคุณมีอยู่แล้ว)
      const { token } = await createResetToken(String(user.id));

      // 4) meta สำหรับ email (optional)
      const requestIp =
        ctx?.ip ||
        ctx?.req?.headers?.["x-forwarded-for"] ||
        ctx?.req?.socket?.remoteAddress ||
        "-";

      const requestDevice = ctx?.req?.headers?.["user-agent"] || "-";

      // 5) ส่งเมลผ่าน template ใน PG + SendGrid
      try {
        // 3) สร้างลิงก์ไปหน้า /reset; production ไม่มี URL จริงถือว่า
        // configuration error และ token ที่เพิ่งสร้างจะถูกยกเลิกด้านล่าง
        const resetUrl = buildPasswordResetUrl(token);
        await sendPasswordResetEmail({
          to: user.email,
          locale: user.language ?? "en",
          userName: user.name ?? user.email,
          resetUrl,
          expiryMinutes: RESET_TOKEN_TTL_MIN,
          requestIp: String(requestIp),
          requestDevice: String(requestDevice),
          requestTime: new Date().toISOString(),
        });
      } catch (err) {
        // Preserve the non-enumerating response and make the unsent token
        // unusable. The mailer already records the provider failure.
        await invalidateResetToken(token).catch(() => void 0);
        console.error("[requestPasswordReset] email delivery failed", sanitizeLogValue(err));
      }

      return true;
    },
    resetPassword: async(_: any, { token, newPassword }: { token: string; newPassword: string }, ctx: any)=>{
      if (!token || token.length > 256) throw new Error("Invalid or expired token");
      const passwordResult = validateNewPassword(newPassword);
      if (!passwordResult.ok) throw new Error("Invalid new password");
      const password_hash = await bcrypt.hash(passwordResult.value, 10);
      const client = await getClient();
      try {
        await client.query("BEGIN");
        const claimed = await client.query<{ id: string; tenant_id: string | null }>(
          `WITH claimed AS (
             UPDATE password_reset_tokens
                SET used = true
              WHERE token_hash = $1 AND used = false AND expires_at > now()
              RETURNING user_id
           )
           UPDATE users u
              SET password_hash = $2,
                  admin_session_version = admin_session_version + 1
             FROM claimed c
            WHERE u.id = c.user_id
           RETURNING u.id, u.tenant_id`,
          [sha256Hex(token), password_hash]
        );
        if (!claimed.rowCount) throw new Error("Invalid or expired token");
        const user = claimed.rows[0];
        await insertSecurityEventInTx(client, {
          tenantId: user.tenant_id, actorUserId: user.id,
          event: "auth.password_reset", outcome: "SUCCESS", source: "RESET_TOKEN",
        });
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }

      // (ออปชัน) revoke sessions อื่นๆ ของ user นี้

      return true;
    },
    verifyEmail: async (_: any, { token }: { token: string }) => {
      const tokenHash = sha256Hex(token);

      const verified = await query(
        `WITH claimed AS (
           UPDATE email_verify_tokens
              SET used_at = now()
            WHERE id = (
              SELECT id FROM email_verify_tokens
               WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()
               LIMIT 1
               FOR UPDATE SKIP LOCKED
            )
            RETURNING user_id
         )
         UPDATE users u
            SET is_email_verified = true
           FROM claimed c
          WHERE u.id = c.user_id
         RETURNING u.id`,
        [tokenHash]
      );
      if (!verified.rowCount) {
        return { ok: false, message: "Invalid or expired token" };
      }

      return { ok: true, message: "Email verified successfully" };
    },
    // resolver ตัวอย่าง
    updateMe: async (_:any, { data }: { data: any }, ctx:any) => {
      const { author_id, scope, isAuthenticated } = requireAuth(ctx);
      const { name, phone, username, language, gender, themePreference, notifications_enabled } = data;
      // gender รับเฉพาะ 'male'/'female'/null (ไม่งั้นไม่แตะค่าเดิม)
      const genderVal = gender === "male" || gender === "female" ? gender : null;
      const themePreferenceVal =
        themePreference === "light" || themePreference === "dark" || themePreference === "system"
          ? themePreference
          : null;
      // เดิม `language` ไม่ validate เลย (รับ string อะไรก็ได้ตรงเข้า DB) ต่างจาก themePreference
      // ที่ whitelist ก่อนเข้า COALESCE — แก้ให้เข้มเท่ากัน กัน column กลายเป็นค่าที่ i18n dictionary
      // (apps/web/i18n) ไม่รู้จัก ซึ่งจะ getMessage() แล้วได้ key เปล่ากลับมาแทนข้อความจริง
      const languageVal = language === "th" || language === "en" ? language : null;

      console.log("[Mutation] updateMe :", author_id, { fields: Object.keys(data) });
      const { rows } = await query(
        `UPDATE users SET
          name = COALESCE($1, name),
          phone = COALESCE($2, phone),
          language = COALESCE($3, language),
          gender = COALESCE($4, gender),
          theme_preference = COALESCE($5, theme_preference),
          notifications_enabled = COALESCE($6, notifications_enabled),
          updated_at = NOW()
        WHERE id = $7
        RETURNING id, name, email, phone, username, language, gender, theme_preference AS "themePreference", avatar, notifications_enabled`,
        [name, phone, languageVal, genderVal, themePreferenceVal, notifications_enabled, author_id]
      );
      return rows[0];
    },
    // upsertPost: async (
    //   _: any,
    //   { id, data, images, image_ids_delete }: {
    //     id?: string;
    //     data: any;
    //     images?: Array<Promise<GraphQLUploadFile>>;
    //     image_ids_delete?: Array<string | number>;
    //   },
    //   ctx: any
    // ) => {
    //   const { author_id, scope, isAuthenticated } = requireAuth(ctx);
    //   console.log("[Mutation] upsertPost :", author_id, data, image_ids_delete);

    //   const { revisionId, result } = await runInTransaction(author_id, async (client, ctx) => {
    //     let postId: string;

    //     // ============================================================
    //     // 1) UPSERT POSTS
    //     // ============================================================
    //     const commonFields = [
    //       data.first_last_name || null,
    //       data.id_card || null,
    //       data.title || null,
    //       data.transfer_amount || 0,
    //       data.transfer_date ? new Date(data.transfer_date) : null,
    //       data.website || null,
    //       data.province_id || null,
    //       data.detail || null,
    //       data.status || "public",
    //     ];

    //     if (id) {
    //       const { rows } = await client.query(
    //         `UPDATE posts
    //           SET first_last_name=$1, id_card=$2, title=$3,
    //               transfer_amount=$4, transfer_date=$5, website=$6,
    //               province_id=$7, detail=$8, status=$9,
    //               updated_at=NOW()
    //         WHERE id=$10
    //         RETURNING id`,
    //         [...commonFields, id]
    //       );
    //       postId = rows[0].id;
    //     } else {
    //       const { rows } = await client.query(
    //         `INSERT INTO posts (
    //           first_last_name, id_card, title,
    //           transfer_amount, transfer_date, website,
    //           province_id, detail,
    //           status, author_id, created_at, updated_at
    //         ) VALUES (
    //           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NOW(),NOW()
    //         )
    //         RETURNING id`,
    //         [...commonFields, author_id]
    //       );
    //       postId = rows[0].id;
    //     }

    //     // ============================================================
    //     // 2) TEL NUMBERS (insert/update/delete)
    //     // ============================================================
    //     if (Array.isArray(data.tel_numbers)) {
    //       console.log(`[TEL_SYNC] Incoming tel_numbers count = ${data.tel_numbers.length}`);

    //       for (const tel of data.tel_numbers) {
    //         const mode = tel.mode?.toLowerCase();
    //         const telId = tel.id;
    //         const phone = tel.tel;
    //         const post = postId;

    //         console.log(
    //           `[TEL_SYNC] mode=${mode} | id=${telId} | tel="${phone}" | postId=${post}`
    //         );

    //         if (mode === "deleted") {
    //           console.log(
    //             `[TEL_DELETE] DELETE FROM post_tel_numbers WHERE id=${telId} AND post_id=${post}`
    //           );

    //           await client.query(
    //             `DELETE FROM post_tel_numbers WHERE id=$1 AND post_id=$2`,
    //             [telId, post]
    //           );

    //           console.log(`[TEL_DELETE] success id=${telId}`);

    //         } else if (mode === "edited") {
    //           console.log(
    //             `[TEL_UPDATE] UPDATE post_tel_numbers SET tel="${phone}" WHERE id=${telId} AND post_id=${post}`
    //           );

    //           await client.query(
    //             `UPDATE post_tel_numbers SET tel=$1 WHERE id=$2 AND post_id=$3`,
    //             [phone, telId, post]
    //           );

    //           console.log(`[TEL_UPDATE] success id=${telId}, newTel="${phone}"`);

    //         } else if (mode === "new") {
    //           console.log(
    //             `[TEL_INSERT] INSERT INTO post_tel_numbers (post_id, tel) VALUES (${post}, "${phone}")`
    //           );

    //           await client.query(
    //             `INSERT INTO post_tel_numbers (post_id, tel)
    //             VALUES ($1,$2) ON CONFLICT DO NOTHING`,
    //             [post, phone]
    //           );

    //           console.log(`[TEL_INSERT] success tel="${phone}"`);
    //         } else {
    //           console.warn(`[TEL_SYNC] Unknown mode="${mode}" for id=${telId}`);
    //         }
    //       }
    //     }


    //     // ============================================================
    //     // 3) SELLER ACCOUNTS (insert/update/delete)
    //     // ============================================================
    //     if (Array.isArray(data.seller_accounts)) {
    //       for (const acc of data.seller_accounts) {
    //         if (acc.mode === "deleted") {
    //           await client.query(`DELETE FROM post_seller_accounts WHERE id=$1 AND post_id=$2`, [acc.id, postId]);
    //         } else if (acc.mode === "edited") {
    //           await client.query(
    //             `UPDATE post_seller_accounts
    //               SET bank_id=$1, bank_name=$2, seller_account=$3
    //             WHERE id=$4 AND post_id=$5`,
    //             [acc.bank_id, acc.bank_name, acc.seller_account || "", acc.id, postId]
    //           );
    //         } else if (acc.mode === "new") {
    //           await client.query(
    //             `INSERT INTO post_seller_accounts (post_id, bank_id, bank_name, seller_account)
    //             VALUES ($1,$2,$3,$4)
    //             ON CONFLICT DO NOTHING`,
    //             [postId, acc.bank_id, acc.bank_name, acc.seller_account || ""]
    //           );
    //         }
    //       }
    //     }

    //     // ============================================================
    //     // 4) ลบรูปเก่า (ถ้ามี)
    //     // ============================================================
    //     if (image_ids_delete?.length) {
    //       await client.query(
    //         `DELETE FROM post_images WHERE post_id = $1 AND file_id = ANY($2::int[])`,
    //         [postId, image_ids_delete.map((id: any) => parseInt(id, 10))]
    //       );
    //     }

    //     // ============================================================
    //     // 5) เพิ่มรูปใหม่ (stream)
    //     // ============================================================
    //     if (images?.length) {
    //       const fileRows: any[] = [];

    //       for (const pf of images) {
    //         const upload = await pf; // GraphQLUploadFile

    //         const ext = path.extname(upload.filename || "");
    //         const renameTo = `post-${postId}-${Date.now()}${ext || ""}`;

    //         const row = await persistUploadStream(upload, renameTo);
    //         fileRows.push(row);
    //       }

    //       if (fileRows.length) {
    //         const values = fileRows.map((_, i) => `($1, $${i + 2})`).join(", ");
    //         await client.query(
    //           `INSERT INTO post_images (post_id, file_id) VALUES ${values}`,
    //           [postId, ...fileRows.map((r) => r.id)]
    //         );
    //       }
    //     }

    //     // ============================================================
    //     // 6) ดึงข้อมูลโพสต์กลับพร้อมรูป
    //     // ============================================================
    //     const { rows: posts } = await client.query(`SELECT * FROM posts WHERE id=$1`, [postId]);
    //     const { rows: imgs } = await client.query(
    //       `SELECT f.id, f.relpath
    //         FROM post_images pi
    //         JOIN files f ON f.id = pi.file_id
    //         WHERE pi.post_id=$1
    //         ORDER BY pi.id`,
    //       [postId]
    //     );

    //     // ============================================================
    //     // 7) LOG
    //     // ============================================================
    //     await addLog(
    //       "info",
    //       id ? "post-update" : "post-create",
    //       id ? "User updated a post" : "User created a post",
    //       { author_id, postId }
    //     );

    //     // ============================================================
    //     // RETURN
    //     // ============================================================
    //     return {
    //       ...posts[0],
    //       images: imgs.map((r: any) => ({
    //         id: r.id,
    //         url: buildFileUrlById(r.id),
    //       })),
    //     };
    //   });

    //   return result;
    // },

  upsertPost: async (
      _: any,
      {
        id,
        data,
        images,
        image_ids_delete,
      }: {
        id?: string;
        data: any;
        images?: Array<Promise<GraphQLUploadFile>>;
        image_ids_delete?: Array<string | number>;
      },
      ctx: any
    ) => {
      // const { author_id, scope, isAuthenticated } = requireAuth(ctx);
      const auth =  requireAuth(ctx);
      if (!auth.isAuthenticated || !auth.author_id) {
        throw new Error("Unauthenticated");
      }
      const author_id = String(auth.author_id);
      const moderator = await canModerateCommunityPosts(ctx);


      // ✅ ให้เก็บ postId ไว้ใช้ emit หลัง commit
      let finalPostId: string | null = null;
      let finalTitle: string | null = null;
      let finalSummary: string | null = null;
      let finalUrl: string | null = null;
      let finalAutoPublish: boolean | null = null;

      // ✅ NEW: เก็บ tel_numbers ที่ “สถานะล่าสุดหลัง sync”
      let finalTelNumbers: Array<{ id: number; tel: string }> | null = null;

      const { revisionId, result } = await runInTransaction(author_id, async (client, ctx) => {
        if (id && !(await lockCommunityPosts(client, [id], author_id, moderator))) {
          throw new GraphQLError("Post not found");
        }

        let postId: string;

        // ============================================================
        // 1) UPSERT POSTS
        // ============================================================
        // ✅ normalize auto_publish ให้เป็น boolean แน่นอน
        const autoPublish =
          typeof data.auto_publish === "boolean"
            ? data.auto_publish
            : data.auto_publish == null
              ? true
              : String(data.auto_publish).toLowerCase() === "true" || String(data.auto_publish) === "1";

        const commonFields = [
          data.first_last_name || null, // $1
          data.id_card || null, // $2
          data.title || null, // $3
          data.transfer_amount || 0, // $4
          data.transfer_date ? new Date(data.transfer_date) : null, // $5
          data.website || null, // $6
          data.province_id || null, // $7
          data.detail || null, // $8
          data.status || "public", // $9
          autoPublish, // $10 ✅ NEW
        ];

        if (id) {
          const { rows } = await client.query(
            `UPDATE posts
              SET first_last_name=$1, id_card=$2, title=$3,
                  transfer_amount=$4, transfer_date=$5, website=$6,
                  province_id=$7, detail=$8, status=$9,
                  auto_publish=$10,
                  updated_at=NOW()
            WHERE id=$11
            RETURNING id`,
            [...commonFields, id]
          );
          postId = rows[0].id;
        } else {
          const { rows } = await client.query(
            `INSERT INTO posts (
              first_last_name, id_card, title,
              transfer_amount, transfer_date, website,
              province_id, detail,
              status, auto_publish,
              author_id, created_at, updated_at
            ) VALUES (
              $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NOW(),NOW()
            )
            RETURNING id`,
            [...commonFields, author_id]
          );
          postId = rows[0].id;
        }

        // ============================================================
        // 2) TEL NUMBERS (insert/update/delete)
        // ============================================================
        const hasTelNumbers = Array.isArray(data.tel_numbers);

        if (hasTelNumbers) {
          console.log(`[TEL_SYNC] Incoming tel_numbers count = ${data.tel_numbers.length}`);

          for (const tel of data.tel_numbers) {
            const mode = String(tel.mode ?? "").toLowerCase();
            const telId = tel.id;
            const phone = tel.tel;
            const post = postId;


            if (mode === "deleted") {
              await client.query(`DELETE FROM post_tel_numbers WHERE id=$1 AND post_id=$2`, [telId, post]);
            } else if (mode === "edited") {
              await client.query(`UPDATE post_tel_numbers SET tel=$1 WHERE id=$2 AND post_id=$3`, [
                phone,
                telId,
                post,
              ]);
            } else if (mode === "new") {
              await client.query(
                `INSERT INTO post_tel_numbers (post_id, tel)
                VALUES ($1,$2) ON CONFLICT DO NOTHING`,
                [post, phone]
              );
            } else {
            }
          }
        }

        // ✅ NEW: ดึง tel_numbers ล่าสุดจาก DB (หลัง sync) เพื่อเอาไป emit
        let telRows: Array<{ id: number; tel: string }> = [];
        if (hasTelNumbers) {
          const { rows } = await client.query(
            `SELECT id, tel
            FROM post_tel_numbers
            WHERE post_id=$1
            ORDER BY id`,
            [postId]
          );
          telRows = rows ?? [];
        }

        // ============================================================
        // 3) SELLER ACCOUNTS (insert/update/delete)
        // ============================================================
        if (Array.isArray(data.seller_accounts)) {
          for (const acc of data.seller_accounts) {
            const mode = String(acc.mode ?? "").toLowerCase();

            if (mode === "deleted") {
              await client.query(`DELETE FROM post_seller_accounts WHERE id=$1 AND post_id=$2`, [acc.id, postId]);
            } else if (mode === "edited") {
              await client.query(
                `UPDATE post_seller_accounts
                  SET bank_id=$1, bank_name=$2, seller_account=$3
                WHERE id=$4 AND post_id=$5`,
                [acc.bank_id, acc.bank_name, acc.seller_account || "", acc.id, postId]
              );
            } else if (mode === "new") {
              await client.query(
                `INSERT INTO post_seller_accounts (post_id, bank_id, bank_name, seller_account)
                VALUES ($1,$2,$3,$4)
                ON CONFLICT DO NOTHING`,
                [postId, acc.bank_id, acc.bank_name, acc.seller_account || ""]
              );
            }
          }
        }

        // ============================================================
        // 4) ลบรูปเก่า (ถ้ามี)
        // ============================================================
        if (image_ids_delete?.length) {
          await client.query(
            `DELETE FROM post_images WHERE post_id = $1 AND file_id = ANY($2::int[])`,
            [postId, image_ids_delete.map((id: any) => parseInt(id, 10))]
          );
        }

        // ============================================================
        // 5) เพิ่มรูปใหม่ (stream)
        // ============================================================
        if (images?.length) {
          const fileRows: any[] = [];

          for (const pf of images) {
            const upload = await pf; // GraphQLUploadFile
            const ext = path.extname(upload.filename || upload.fileName || "");
            const renameTo = `post-${postId}-${Date.now()}${ext || ""}`;

            const row = await persistUploadStream(upload, renameTo, {
              visibility: "public",
              ownerUserId: author_id,
              maxBytes: 10 * 1024 * 1024,
              allowedMimeTypes: SAFE_IMAGE_UPLOAD_MIME_TYPES,
            });
            fileRows.push(row);
          }

          if (fileRows.length) {
            const values = fileRows.map((_, i) => `($1, $${i + 2})`).join(", ");
            await client.query(`INSERT INTO post_images (post_id, file_id) VALUES ${values}`, [
              postId,
              ...fileRows.map((r) => r.id),
            ]);
          }
        }

        // ============================================================
        // 6) ดึงข้อมูลโพสต์กลับพร้อมรูป
        // ============================================================
        const { rows: posts } = await client.query(`SELECT * FROM posts WHERE id=$1`, [postId]);
        const { rows: imgs } = await client.query(
          `SELECT f.id, f.relpath
            FROM post_images pi
            JOIN files f ON f.id = pi.file_id
            WHERE pi.post_id=$1
            ORDER BY pi.id`,
          [postId]
        );

        // ============================================================
        // 7) LOG
        // ============================================================
        await addLog("info", id ? "post-update" : "post-create", id ? "User updated a post" : "User created a post", {
          author_id,
          postId,
        });

        // ============================================================
        // RETURN
        // ============================================================
        const out: any = {
          ...posts[0],
          images: imgs.map((r: any) => ({
            id: r.id,
            url: buildFileUrlById(r.id),
          })),
        };

        // ✅ ใส่ tel_numbers ในผลลัพธ์ด้วย (ถ้ามีส่งมา)
        if (hasTelNumbers) {
          out.tel_numbers = telRows.map((t) => ({ id: t.id, tel: t.tel }));
        }

        // ✅ เก็บค่าที่ต้องใช้หลัง commit
        finalPostId = out.id;
        finalTitle = out.title ?? null;
        finalSummary = out.detail ?? null;
        finalUrl = out.website ?? null;
        finalAutoPublish = typeof out.auto_publish === "boolean" ? out.auto_publish : null;

        // ✅ NEW: เก็บ tel_numbers ล่าสุดเพื่อ emit
        finalTelNumbers = hasTelNumbers ? out.tel_numbers ?? [] : null;

        return out;
      });


      // ============================================================
      // ✅ EMIT EVENT (หลัง commit เท่านั้น)
      // ============================================================
      return result;
    },
    deletePost: async (_: any, { id }: { id: string }, ctx: any) => {
      // const { author_id } = requireAuth(ctx);
      const auth =  requireAuth(ctx);
      if (!auth.isAuthenticated || !auth.author_id) {
        throw new Error("Unauthenticated");
      }
      const author_id = String(auth.author_id);
      const moderator = await canModerateCommunityPosts(ctx);


      type PostSnap = {
        postId: string;
        title?: string | null;
        summary?: string | null;
        url?: string | null;
        images?: Array<{ id: number | string; url: string }>;
        auto_publish?: boolean | null;
      };

      const { revisionId, result } = await runInTransaction<{ ok: boolean; snap: PostSnap | null }>(
        author_id,
        async (client) => {
          if (!(await lockCommunityPosts(client, [id], author_id, moderator))) {
            return { ok: false, snap: null };
          }

          // ✅ 0) snapshot ก่อนลบ
          const { rows: posts } = await client.query(
            `SELECT id, title, detail, website, auto_publish
            FROM posts
            WHERE id = $1`,
            [id]
          );

          if (!posts?.[0]) {
            return { ok: false, snap: null };
          }

          const p = posts[0];

          const { rows: imgs } = await client.query(
            `SELECT f.id, f.relpath
            FROM post_images pi
            JOIN files f ON f.id = pi.file_id
            WHERE pi.post_id = $1
            ORDER BY pi.id`,
            [id]
          );

          const snap: PostSnap = {
            postId: p.id,
            title: p.title ?? null,
            summary: p.detail ?? null,
            url: p.website ?? null,
            auto_publish: p.auto_publish ?? null,
            images: imgs.map((r: any) => ({
              id: r.id,
              url: buildFileUrlById(r.id),
            })),
          };

          // ✅ 1) ลบโพสต์
          const res = await client.query(`DELETE FROM posts WHERE id = $1`, [id]);

          // ✅ 2) log
          await addLog("info", "post-delete", "User deleted post", {
            author_id,
            postId: id,
            affectedRows: res.rowCount,
          });

          const ok = (res.rowCount ?? 0) === 1;
          return { ok, snap: ok ? snap : null };
        }
      );

      return result.ok;
    },
    deletePosts: async (_: any, { ids }: { ids: string[] }, ctx: any) => {
      // const { author_id } = requireAuth(ctx);
      const auth =  requireAuth(ctx);
      if (!auth.isAuthenticated || !auth.author_id) {
        throw new Error("Unauthenticated");
      }
      const author_id = String(auth.author_id);
      const moderator = await canModerateCommunityPosts(ctx);


      if (!Array.isArray(ids) || ids.length === 0) {
        throw new GraphQLError("No IDs provided", { extensions: { code: "BAD_USER_INPUT" } });
      }

      const validIds = ids.filter((id) => /^[0-9a-fA-F-]{36}$/.test(id));
      if (validIds.length === 0) {
        throw new GraphQLError("Invalid UUIDs", { extensions: { code: "BAD_USER_INPUT" } });
      }

      // เก็บ snapshot หลัง commit
      let snaps: Array<{
        postId: string;
        title?: string | null;
        summary?: string | null;
        url?: string | null;
        images?: Array<{ id: number | string; url: string }>;
        auto_publish?: boolean | null;
      }> = [];

      const { revisionId, result } = await runInTransaction<boolean>(author_id, async (client, ctx) => {
        if (!(await lockCommunityPosts(client, validIds, author_id, moderator))) {
          return false;
        }

        // ✅ 0) snapshot ของทุก post ก่อนลบ
        const { rows: posts } = await client.query(
          `SELECT id, title, detail, website, auto_publish
          FROM posts
          WHERE id = ANY($1::uuid[])`,
          [validIds]
        );

        if (!posts?.length) return false;

        const postIds = posts.map((p: any) => p.id);

        const { rows: imgs } = await client.query(
          `SELECT pi.post_id, f.id AS file_id
          FROM post_images pi
          JOIN files f ON f.id = pi.file_id
          WHERE pi.post_id = ANY($1::uuid[])
          ORDER BY pi.id`,
          [postIds]
        );

        const imagesByPost = new Map<string, Array<{ id: number | string; url: string }>>();
        for (const r of imgs) {
          const arr = imagesByPost.get(r.post_id) ?? [];
          arr.push({ id: r.file_id, url: buildFileUrlById(r.file_id) });
          imagesByPost.set(r.post_id, arr);
        }

        snaps = posts.map((p: any) => ({
          postId: p.id,
          title: p.title ?? null,
          summary: p.detail ?? null,
          url: p.website ?? null,
          auto_publish: p.auto_publish ?? null,
          images: imagesByPost.get(p.id) ?? [],
        }));

        // ✅ 1) ลบ
        const res = await client.query(`DELETE FROM posts WHERE id = ANY($1::uuid[])`, [validIds]);
        const deletedCount = res.rowCount ?? 0;

        // ✅ 2) log
        await addLog("info", "post-delete", `Deleted ${deletedCount} posts`, {
          userId: author_id,
          deletedCount,
          postIds: validIds,
        });

        return deletedCount > 0;
      });

      return result;
    },
    clonePost: async (
      _: any,
      { id }: { id: string },
      ctx: any
    ) => {
      // const { author_id, scope, isAuthenticated } = requireAuth(ctx);
      const auth =  requireAuth(ctx);
      if (!auth.isAuthenticated || !auth.author_id) {
        throw new Error("Unauthenticated");
      }
      const author_id = String(auth.author_id);
      const moderator = await canModerateCommunityPosts(ctx);


      const { revisionId, result } =  await runInTransaction(author_id, async (client, ctx) => {
        if (!(await lockCommunityPosts(client, [id], author_id, moderator))) {
          throw new GraphQLError("Source post not found");
        }

        // ==================================
        // 1) หา source post
        // ==================================
        const { rows: srcPosts } = await client.query(
          `SELECT *
          FROM posts
          WHERE id = $1`,
          [id]
        );
        if (!srcPosts.length) {
          throw new Error("Source post not found");
        }
        const src = srcPosts[0];

        // ==================================
        // 2) insert post ใหม่
        // ==================================
        const { rows: newPostRows } = await client.query(
          `INSERT INTO posts (
            first_last_name,
            id_card,
            title,
            transfer_amount,
            transfer_date,
            website,
            province_id,
            detail,
            status,
            author_id,
            created_at,
            updated_at
          )
          VALUES (
            $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NOW(),NOW()
          )
          RETURNING id`,
          [
            src.first_last_name,
            src.id_card,
            (src.title || "") + " Clone",
            src.transfer_amount,
            src.transfer_date,
            src.website,
            src.province_id,
            src.detail,
            src.status,
            author_id,
          ]
        );

        const newPostId = newPostRows[0].id;

        // ==================================
        // 3) clone tel_numbers
        // ==================================
        const { rows: srcTels } = await client.query(
          `SELECT tel FROM post_tel_numbers WHERE post_id=$1`,
          [id]
        );
        if (srcTels.length) {
          const values = srcTels.map((_:any, i:any) => `($1, $${i + 2})`).join(", ");
          await client.query(
            `INSERT INTO post_tel_numbers (post_id, tel)
            VALUES ${values}`,
            [newPostId, ...srcTels.map((r:any) => r.tel)]
          );
        }

        // ==================================
        // 4) clone seller_accounts
        // ==================================
        const { rows: srcAccs } = await client.query(
          `SELECT bank_id, bank_name, seller_account
          FROM post_seller_accounts
          WHERE post_id=$1`,
          [id]
        );
        if (srcAccs.length) {
          const values = srcAccs
            .map((_:any, i:any) => {
              const base = 1 + i * 3;
              return `($1, $${base + 1}, $${base + 2}, $${base + 3})`;
            })
            .join(", ");

          const params: any[] = [newPostId];
          srcAccs.forEach((r:any) => {
            params.push(r.bank_id, r.bank_name, r.seller_account || "");
          });

          await client.query(
            `INSERT INTO post_seller_accounts
              (post_id, bank_id, bank_name, seller_account)
            VALUES ${values}`,
            params
          );
        }

        // ==================================
        // 5) clone images
        // ==================================
        const { rows: srcImgs } = await client.query(
          `SELECT file_id
          FROM post_images
          WHERE post_id=$1
          ORDER BY id`,
          [id]
        );
        if (srcImgs.length) {
          const values = srcImgs.map((_:any, i:any) => `($1, $${i + 2})`).join(", ");
          await client.query(
            `INSERT INTO post_images (post_id, file_id)
            VALUES ${values}`,
            [newPostId, ...srcImgs.map((r:any) => r.file_id)]
          );
        }

        // ==================================
        // 6) LOG
        // ==================================
        await addLog(
          "info",
          "post-clone",
          "User cloned a post",
          { author_id, source_post_id: id, cloned_post_id: newPostId }
        );

        // ❗ สำคัญ: RETURN เป็น string ตรง ๆ ไม่ห่อ object ใด ๆ
        return newPostId;
      });

      return result;
    },
    createChat: async (
      _: any,
      { name, isGroup, memberIds }: { name?: string; isGroup: boolean; memberIds: string[] },
      ctx: any
    ) => {
      // const { author_id } = requireAuth(ctx);
      const auth =  requireAuth(ctx);
      if (!auth.isAuthenticated || !auth.author_id) {
        throw new Error("Unauthenticated");
      }
      const author_id = String(auth.author_id);

      console.log("[Mutation] createChat :", author_id);

      const { result } = await runInTransaction(author_id, async (client, ctx) => {
        // 1) normalize members (รวม creator)
        const incoming = Array.isArray(memberIds) ? memberIds.filter(Boolean) : [];
        const allMembers = Array.from(new Set([author_id, ...incoming]));

        // 2) directKey สำหรับ 1:1
        let directKey: string | null = null;

        if (!isGroup) {
          if (allMembers.length !== 2) {
            throw new Error("1:1 chat ต้องมีสมาชิก 2 คน (รวมผู้สร้าง)");
          }
          const [a, b] = [...allMembers].sort();
          directKey = `${a}:${b}`;
        }

        // 3) INSERT / UPSERT กันซ้ำ
        // no-op update เพื่อให้ RETURNING ทำงาน โดยไม่ต้องมี updated_at
        const { rows: chatRows } = await client.query(
          `
          INSERT INTO chats (name, is_group, created_by, direct_key)
          VALUES ($1, $2, $3, $4)
          ON CONFLICT (direct_key)
          DO UPDATE SET direct_key = chats.direct_key
          RETURNING *, (xmax = 0) AS is_new
          `,
          [
            isGroup ? (name || null) : null, // 1:1 ไม่ตั้ง name (กันสับสน)
            isGroup,
            author_id,
            directKey,
          ]
        );

        const chat = chatRows[0];
        const isNew = !!chat.is_new;

        // 4) เพิ่มสมาชิก
        for (const uid of allMembers) {
          await client.query(
            `
            INSERT INTO chat_members (chat_id, user_id)
            VALUES ($1, $2)
            ON CONFLICT DO NOTHING
            `,
            [chat.id, uid]
          );
        }

        // 5) ดึง creator + members
        const creator = await client.query(`SELECT * FROM users WHERE id = $1`, [chat.created_by]);

        const mem = await client.query(
          `
          SELECT u.*
          FROM chat_members m
          JOIN users u ON m.user_id = u.id
          WHERE m.chat_id = $1
          `,
          [chat.id]
        );

        // 6) log
        await addLog("info", "chat-create", isNew ? "Chat created" : "Chat reused", {
          chatId: chat.id,
          userId: author_id,
          isGroup,
          directKey,
          members: allMembers.length,
          isNew,
        });

        return {
          ...chat,
          is_new: isNew,
          created_by: creator.rows[0],
          members: mem.rows,
        };
      });

      // ✅ Notification นอก txn (ส่งเฉพาะสร้างใหม่จริง)
      const chat = result as any;
      const creatorUser = chat.created_by;
      const members = chat.members as any[];

      const recipients = members.filter((m: any) => m.id !== author_id);

      if (chat.is_new) {
        await Promise.all(
          recipients.map((m: any) =>
            createNotification({
              user_id: m.id,
              type: "CHAT_CREATED",
              title: chat.is_group
                ? `คุณถูกเพิ่มในกลุ่ม "${chat.name || ""}"`
                : `เริ่มแชทใหม่กับ ${creatorUser.name}`,
              message: chat.is_group
                ? `${creatorUser.name} สร้างห้องและเพิ่มคุณเข้ากลุ่ม`
                : `${creatorUser.name} เริ่มคุยกับคุณ`,
              entity_type: "chat",
              entity_id: chat.id,
              data: {
                chat_id: chat.id,
                chat_name: chat.name,
                is_group: chat.is_group,
                actor_id: creatorUser.id,
                actor_name: creatorUser.name,
              },
            })
          )
        );
      }

      delete chat.is_new;
      return chat;
    },
    addMember: async (_:any, { chat_id, user_id }:{chat_id:string, user_id:string}, ctx:any) => {
      // const { author_id, scope, isAuthenticated } = requireAuth(ctx);
      const auth =  requireAuth(ctx);
      if (!auth.isAuthenticated || !auth.author_id) {
        throw new Error("Unauthenticated");
      }
      const author_id = String(auth.author_id);

      console.log("[Mutation] addMember :", author_id);

      const { revisionId, result } = await runInTransaction(author_id, async (client, ctx) => {
        const membership = await client.query(
          `SELECT c.is_group
             FROM chats c
             JOIN chat_members mine ON mine.chat_id = c.id AND mine.user_id = $2
            WHERE c.id = $1
            FOR UPDATE OF c`,
          [chat_id, author_id]
        );
        if (!membership.rows[0]?.is_group) {
          throw new GraphQLError("Chat membership required", {
            extensions: { code: "FORBIDDEN", http: { status: 403 } },
          });
        }
        await client.query(
          `INSERT INTO chat_members (chat_id, user_id)
           VALUES ($1, $2)
           ON CONFLICT DO NOTHING`,
          [chat_id, user_id]
        );

        await addLog('info', 'add-member', 'Add members', { chat_id,  user_id});

        return true;
      });

      return result;
    },
    sendMessage: async (
      _: any,
      {
        chat_id,
        text,
        to_user_ids,
        images,
        audio,
        audio_duration_sec,
        location,
        reply_to_id,
        client_message_id
      }: {
        chat_id: string;
        text: string;
        to_user_ids: string[];
        images?: Promise<any>[]; // Upload scalar list
        audio?: Promise<any> | null; // Upload scalar
        audio_duration_sec?: number | null;
        location?: {
          latitude: number;
          longitude: number;
          placeName?: string | null;
          googleMapsUrl?: string | null;
        } | null;
        reply_to_id?: string | null;
        client_message_id?: string | null;
      },
      ctx: any
    ) => {
      // const { author_id, scope, isAuthenticated } = requireAuth(ctx);
      const auth =  requireAuth(ctx);
      if (!auth.isAuthenticated || !auth.author_id) {
        throw new Error("Unauthenticated");
      }
      const author_id = String(auth.author_id);
      const normalizedClientMessageId =
        String(client_message_id ?? "").trim() || null;

      if (normalizedClientMessageId && normalizedClientMessageId.length > 128) {
        throw new Error("client_message_id is too long");
      }

      type SendMessagePayload = {
        id: any;
        chat_id: any;
        sender: any;
        type: string;
        text: any;
        location: any;
        created_at: string;
        to_user_ids: string[];
        images: Array<{
          id: any;
          url: any;
          file_id: any;
          mime: any;
          width: any;
          height: any;
        }>;
        audio: {
          file_id: any;
          url: any;
          mime: any;
          duration_sec: any;
        } | null;
        myReceipt: {
          deliveredAt: string;
          readAt: string | null;
          isRead: boolean;
        };
        readers: any[];
        readersCount: number;
        is_deleted: boolean;
        deleted_at: string | null;
        reply_to_id: any;
        reply_to: any;
      };

      const normalizeLocation = (input: any) => {
        if (!input) return null;
        const latitude = Number(input?.latitude);
        const longitude = Number(input?.longitude);
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
        if (latitude < -90 || latitude > 90) return null;
        if (longitude < -180 || longitude > 180) return null;

        const placeName = String(input?.placeName ?? "").trim() || null;
        const rawUrl = String(input?.googleMapsUrl ?? "").trim();
        const googleMapsUrl = /^https?:\/\//i.test(rawUrl)
          ? rawUrl
          : `https://maps.google.com/?q=${latitude},${longitude}`;

        return {
          latitude,
          longitude,
          placeName,
          googleMapsUrl,
        };
      };

      const normalizedLocation = normalizeLocation(location);

      const hydrateMessageById = async (
        messageId: string
      ): Promise<SendMessagePayload | null> => {
        const baseQ = await query(
          `
          SELECT
            m.*,
            (m.deleted_at IS NOT NULL) AS is_deleted,
            row_to_json(u.*) AS sender_json,
            (
              SELECT COALESCE(json_agg(row_to_json(mi.*)), '[]'::json)
              FROM message_images mi
              WHERE mi.message_id = m.id
            ) AS images_json,
            (
              SELECT json_build_object(
                'delivered_at', r.delivered_at,
                'read_at',      r.read_at,
                'is_read',      (r.read_at IS NOT NULL)
              )
              FROM message_receipts r
              WHERE r.message_id = m.id AND r.user_id = $2
              LIMIT 1
            ) AS my_receipt_json,
            (
              SELECT COALESCE(json_agg(row_to_json(ru.*) ORDER BY r2.read_at ASC), '[]'::json)
              FROM message_receipts r2
              JOIN users ru ON ru.id = r2.user_id
              WHERE r2.message_id = m.id AND r2.read_at IS NOT NULL
            ) AS readers_json,
            (
              SELECT COUNT(*)::INT
              FROM message_receipts r3
              WHERE r3.message_id = m.id AND r3.read_at IS NOT NULL
            ) AS readers_count
          FROM messages m
          LEFT JOIN users u ON u.id = m.sender_id
          WHERE m.id = $1
          LIMIT 1
          `,
          [messageId, author_id]
        );

        const r = baseQ.rows[0];
        if (!r) return null;

        let replyTo: any = null;
        if (r.reply_to_id) {
          const replyQ = await query(
            `
            SELECT
              m.*,
              row_to_json(u.*) AS sender_json,
              (
                SELECT COALESCE(json_agg(row_to_json(mi.*)), '[]'::json)
                FROM message_images mi
                WHERE mi.message_id = m.id
              ) AS images_json
            FROM messages m
            LEFT JOIN users u ON u.id = m.sender_id
            WHERE m.id = $1
            LIMIT 1
            `,
            [r.reply_to_id]
          );
          const rp = replyQ.rows[0];
          if (rp) {
            const replyAudioFileId = rp.audio_file_id ?? null;
            const replyAudio = replyAudioFileId
              ? {
                  file_id: replyAudioFileId,
                  url: buildFileUrlById(Number(replyAudioFileId)),
                  mime: rp.audio_mime ?? null,
                  duration_sec:
                    typeof rp.audio_duration_sec === "number"
                      ? rp.audio_duration_sec
                      : null,
                }
              : null;

            const replyType =
              String(rp.message_type || "").trim() ||
              (rp.location_json
                ? "LOCATION"
                : replyAudioFileId
                ? "AUDIO"
                : rp.text
                ? "TEXT"
                : "TEXT");

            replyTo = {
              id: rp.id,
              type: replyType,
              text: rp.text,
              location: rp.location_json ?? null,
              audio: replyAudio,
              sender: rp.sender_json,
              images: Array.isArray(rp.images_json)
                ? rp.images_json.map((i: any) => ({
                    id: i.id,
                    url: i.url,
                    file_id: i.file_id ?? null,
                    mime: i.mime ?? null,
                    width: i.width ?? null,
                    height: i.height ?? null,
                  }))
                : [],
            };
          }
        }

        const createdISO = new Date(r.created_at).toISOString();
        const mr = r.my_receipt_json || null;

        const audioFileId = r.audio_file_id ?? null;
        const audioPayload = audioFileId
          ? {
              file_id: audioFileId,
              url: buildFileUrlById(Number(audioFileId)),
              mime: r.audio_mime ?? null,
              duration_sec:
                typeof r.audio_duration_sec === "number"
                  ? r.audio_duration_sec
                  : null,
            }
          : null;

        const inferredType =
          String(r.message_type || "").trim() ||
          (r.location_json ? "LOCATION" : audioFileId ? "AUDIO" : "TEXT");

        return {
          id: r.id,
          chat_id: r.chat_id,
          sender: r.sender_json,
          type: inferredType,
          text: r.is_deleted ? "" : r.text || "",
          location: r.location_json ?? null,
          created_at: createdISO,
          to_user_ids: [] as string[],
          images: Array.isArray(r.images_json)
            ? r.images_json.map((img: any) => ({
                id: img.id,
                url: img.url,
                file_id: img.file_id ?? null,
                mime: img.mime ?? null,
                width: img.width ?? null,
                height: img.height ?? null,
              }))
            : [],

          audio: audioPayload,
          myReceipt: {
            deliveredAt: mr?.delivered_at
              ? new Date(mr.delivered_at).toISOString()
              : createdISO,
            readAt: mr?.read_at ? new Date(mr.read_at).toISOString() : null,
            isRead: !!mr?.is_read,
          },
          readers: Array.isArray(r.readers_json) ? r.readers_json : [],
          readersCount: Number(r.readers_count) || 0,
          is_deleted: !!r.is_deleted,
          deleted_at: r.deleted_at ? new Date(r.deleted_at).toISOString() : null,
          reply_to_id: r.reply_to_id || null,
          reply_to: replyTo,
        };
      };

      console.info("[sendMessage] =", author_id, chat_id, to_user_ids);

      if (!UUID_RE.test(String(chat_id))) {
        throw new GraphQLError("Invalid chat id", {
          extensions: { code: "BAD_USER_INPUT", http: { status: 400 } },
        });
      }

      // The room, recipients and sender are server-authoritative. A logged-in
      // user cannot send into an enumerated chat id or notify arbitrary users.
      const rawTo = (to_user_ids || [])
        .filter(Boolean)
        .map((id) => String(id));
      if (
        rawTo.some((id) => !UUID_RE.test(id)) ||
        (reply_to_id && !UUID_RE.test(String(reply_to_id)))
      ) {
        throw new GraphQLError("Invalid message reference", {
          extensions: { code: "BAD_USER_INPUT", http: { status: 400 } },
        });
      }
      const cleanTo = Array.from(
        new Set(
          rawTo.filter((id) => id !== author_id)
        )
      );
      const memberRows = await query<{ user_id: string }>(
        `SELECT user_id FROM chat_members WHERE chat_id = $1`,
        [chat_id]
      );
      const memberIds = new Set(memberRows.rows.map((row) => String(row.user_id)));
      if (!memberIds.has(author_id)) {
        throw new GraphQLError("Chat membership required", {
          extensions: { code: "FORBIDDEN", http: { status: 403 } },
        });
      }
      if (cleanTo.some((id) => !memberIds.has(id))) {
        throw new GraphQLError("Message recipients must be chat members", {
          extensions: { code: "BAD_USER_INPUT", http: { status: 400 } },
        });
      }

      if (normalizedClientMessageId) {
        const existingRes = await query(
          `
          SELECT id
          FROM messages
          WHERE chat_id = $1
            AND sender_id = $2
            AND client_message_id = $3
          LIMIT 1
          `,
          [chat_id, author_id, normalizedClientMessageId]
        );

        const existingId = existingRes.rows[0]?.id;
        if (existingId) {
          const existingMessage = await hydrateMessageById(String(existingId));
          if (existingMessage) return existingMessage;
        }
      }

      // ===== Step 1: Pre-upload images (no transaction) =====
      let uploadedFiles: {
        id: number;
        relpath: string;
        mimetype: string | null;
        filename: string;
      }[] = [];

      let uploadedAudio:
        | {
            id: number;
            relpath: string;
            mimetype: string | null;
            filename: string;
          }
        | null = null;

      if (images && images.length > 0) {
        uploadedFiles = await Promise.all(
          images.map(async (imgPromise) => {
            const upload = await imgPromise; // Upload object (Upload scalar)

            const uploadName = upload?.filename || upload?.fileName || "image";
            const renameTo = `chat_${chat_id}_${Date.now()}_${uploadName}`;
            const fileRow = await persistUploadStream(upload, renameTo, {
              visibility: "private",
              ownerUserId: author_id,
              maxBytes: 10 * 1024 * 1024,
              allowedMimeTypes: SAFE_IMAGE_UPLOAD_MIME_TYPES,
            });

            return {
              id: fileRow.id,
              relpath: fileRow.relpath,
              mimetype: fileRow.mimetype,
              filename: fileRow.filename,
            };
          })
        );
      }

      if (audio) {
        const upload = await audio;
        const rawMime = String(upload?.mimetype || upload?.mimeType || "");
        const rawName = String(upload?.filename || upload?.fileName || "");

        const cleanMime = (m: string) => (m || "").split(";")[0].trim().toLowerCase();
        const ext = path.extname(rawName).toLowerCase();

        const guessAudioMimeFromExt = (e: string) => {
          if (e === ".webm") return "audio/webm";
          if (e === ".ogg" || e === ".oga") return "audio/ogg";
          if (e === ".mp3") return "audio/mpeg";
          if (e === ".wav") return "audio/wav";
          if (e === ".m4a" || e === ".mp4") return "audio/mp4";
          if (e === ".aac") return "audio/aac";
          return "";
        };

        const normalizeRecordedAudioMime = (m: string) => {
          const base = cleanMime(m);
          if (!base) return "";
          if (base === "video/webm") return "audio/webm";
          if (base === "video/mp4") return "audio/mp4";
          if (base === "audio/x-m4a") return "audio/mp4";
          return base;
        };

        const base = cleanMime(rawMime);
        const normalized = normalizeRecordedAudioMime(rawMime) || guessAudioMimeFromExt(ext);

        // Strict but browser-compatible:
        // - Accept audio/*
        // - Accept common MediaRecorder containers sometimes labeled as video/*
        // - Accept octet-stream only when filename looks like audio
        const isAllowedAudio = normalized.startsWith("audio/");
        const isOctetStream = base === "application/octet-stream";

        if (base) {
          if (isOctetStream) {
            if (!isAllowedAudio) throw new Error("Invalid audio mimetype");
          } else if (!isAllowedAudio) {
            throw new Error("Invalid audio mimetype");
          }
        } else {
          // No mimetype given: only accept if we can infer from filename.
          if (!isAllowedAudio) throw new Error("Invalid audio mimetype");
        }

        // Ensure persisted upload has a normalized audio mimetype for correct serving/playback.
        if (isAllowedAudio) {
          (upload as any).mimetype = normalized;
        }

        const uploadName = upload?.filename || upload?.fileName || "voice";
        const renameTo = `voice_${chat_id}_${Date.now()}_${uploadName}`;
        const fileRow = await persistUploadStream(upload, renameTo, {
          visibility: "private",
          ownerUserId: author_id,
          maxBytes: 25 * 1024 * 1024,
          allowedMimeTypes: SAFE_AUDIO_UPLOAD_MIME_TYPES,
        });
        uploadedAudio = {
          id: fileRow.id,
          relpath: fileRow.relpath,
          mimetype: fileRow.mimetype,
          filename: fileRow.filename,
        };
      }

      const normalizedDurationSecRaw =
        typeof audio_duration_sec === "number" ? audio_duration_sec : null;
      const normalizedDurationSec =
        normalizedDurationSecRaw && Number.isFinite(normalizedDurationSecRaw)
          ? Math.max(1, Math.min(60 * 15, Math.round(normalizedDurationSecRaw)))
          : null;

      const messageType = normalizedLocation
        ? "LOCATION"
        : uploadedAudio
        ? "AUDIO"
        : uploadedFiles.length
        ? "IMAGE"
        : "TEXT";

      // ===== Step 2: Use transaction for DB operations =====
      const { revisionId, result } = await runInTransaction<{
        inserted: boolean;
        existingId: string | null;
        fullMessage: SendMessagePayload | null;
      }>(author_id, async (client, ctx) => {
        const requiredMembers = [author_id, ...cleanTo];
        const lockedMembers = await client.query<{ user_id: string }>(
          `SELECT user_id
             FROM chat_members
            WHERE chat_id = $1 AND user_id = ANY($2::uuid[])
            FOR SHARE`,
          [chat_id, requiredMembers]
        );
        const lockedMemberIds = new Set(
          lockedMembers.rows.map((row) => String(row.user_id))
        );
        if (requiredMembers.some((id) => !lockedMemberIds.has(id))) {
          throw new GraphQLError("Chat membership changed", {
            extensions: { code: "FORBIDDEN", http: { status: 403 } },
          });
        }
        if (reply_to_id) {
          const reply = await client.query(
            `SELECT 1 FROM messages WHERE id = $1 AND chat_id = $2 LIMIT 1`,
            [reply_to_id, chat_id]
          );
          if (!reply.rowCount) {
            throw new GraphQLError("Reply message is not in this chat", {
              extensions: { code: "BAD_USER_INPUT", http: { status: 400 } },
            });
          }
        }

        // 1) Insert message (เพิ่ม reply_to_id เข้าไป)
        const msgRes = await client.query(
          `
          INSERT INTO messages (
            chat_id,
            sender_id,
            text,
            reply_to_id,
            client_message_id,
            audio_file_id,
            audio_mime,
            audio_duration_sec,
            message_type,
            location_json
          )
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
          ON CONFLICT (chat_id, sender_id, client_message_id) DO NOTHING
          RETURNING *
          `,
          [
            chat_id,
            author_id,
            text,
            reply_to_id || null,
            normalizedClientMessageId,
            uploadedAudio?.id ?? null,
            uploadedAudio?.mimetype ?? null,
            normalizedDurationSec,
            messageType,
            normalizedLocation,
          ]
        );
        const msg = msgRes.rows[0];

        if (!msg) {
          const existingRes = await client.query(
            `
            SELECT id
            FROM messages
            WHERE chat_id = $1
              AND sender_id = $2
              AND client_message_id = $3
            ORDER BY created_at DESC
            LIMIT 1
            `,
            [chat_id, author_id, normalizedClientMessageId]
          );

          const existingId = existingRes.rows[0]?.id;
          if (!existingId) {
            throw new Error("Cannot resolve duplicated message");
          }

          return { inserted: false, existingId: String(existingId), fullMessage: null };
        }

        // 2) Insert message_images
        if (uploadedFiles.length > 0) {
          for (const f of uploadedFiles) {
            await client.query(
              `
              INSERT INTO message_images (message_id, file_id, url, mime)
              VALUES ($1,$2,$3,$4)
              `,
              [
                msg.id,
                f.id,
                `/${f.relpath}`,
                f.mimetype,
              ]
            );
          }
        }

        // 3) Insert receipts for recipients
        if (cleanTo.length > 0) {
          await client.query(
            `
            INSERT INTO message_receipts (message_id, user_id, delivered_at, read_at)
            SELECT $1, uid, NOW(), NULL
            FROM UNNEST($2::uuid[]) AS u(uid)
            ON CONFLICT (message_id, user_id) DO NOTHING
            `,
            [msg.id, cleanTo]
          );
        }

        // 4) sender receipt
        await client.query(
          `
          INSERT INTO message_receipts (message_id, user_id, delivered_at, read_at)
          VALUES ($1,$2,NOW(),NOW())
          ON CONFLICT (message_id, user_id) DO NOTHING
          `,
          [msg.id, author_id]
        );

        // 5) Hydrate images (ให้เป็น [] แน่นอน ไม่ใช่ null)
        const imgRows = (
          await client.query(
            `
            SELECT id, file_id, url, mime, width, height
            FROM message_images
            WHERE message_id=$1
            `,
            [msg.id]
          )
        ).rows;

        const imagesSafe = Array.isArray(imgRows)
          ? imgRows.map((img: any) => ({
              id: img.id,
              url: img.url,
              file_id: img.file_id ?? null,
              mime: img.mime ?? null,
              width: img.width ?? null,
              height: img.height ?? null,
            }))
          : [];

        const audioSafe = msg.audio_file_id
          ? {
              file_id: msg.audio_file_id,
              url: buildFileUrlById(Number(msg.audio_file_id)),
              mime: msg.audio_mime ?? null,
              duration_sec:
                typeof msg.audio_duration_sec === "number"
                  ? msg.audio_duration_sec
                  : null,
            }
          : null;

        // 5.5) Hydrate reply_to (match Query.messages shape for realtime payload)
        let replyTo: any = null;
        if (msg.reply_to_id) {
          const replyQ = await client.query(
            `
            SELECT
              m.*,
              row_to_json(u.*) AS sender_json,
              (
                SELECT COALESCE(json_agg(row_to_json(mi.*)), '[]'::json)
                FROM message_images mi
                WHERE mi.message_id = m.id
              ) AS images_json
            FROM messages m
            LEFT JOIN users u ON u.id = m.sender_id
            WHERE m.id = $1
            LIMIT 1
            `,
            [msg.reply_to_id]
          );

          const rp = replyQ.rows[0];
          if (rp) {
            const replyAudioFileId = rp.audio_file_id ?? null;
            const replyAudio = replyAudioFileId
              ? {
                  file_id: replyAudioFileId,
                  url: buildFileUrlById(Number(replyAudioFileId)),
                  mime: rp.audio_mime ?? null,
                  duration_sec:
                    typeof rp.audio_duration_sec === "number"
                      ? rp.audio_duration_sec
                      : null,
                }
              : null;

            const replyType =
              String(rp.message_type || "").trim() ||
              (rp.location_json
                ? "LOCATION"
                : replyAudioFileId
                ? "AUDIO"
                : rp.text
                ? "TEXT"
                : "TEXT");

            replyTo = {
              id: rp.id,
              type: replyType,
              text: rp.text,
              location: rp.location_json ?? null,
              audio: replyAudio,
              sender: rp.sender_json ?? null,
              images: Array.isArray(rp.images_json)
                ? rp.images_json.map((i: any) => ({
                    id: i.id,
                    url: i.url,
                    file_id: i.file_id ?? null,
                    mime: i.mime ?? null,
                    width: i.width ?? null,
                    height: i.height ?? null,
                  }))
                : [],
            };
          }
        }

        // 6) Hydrate sender + readers + receipt data (match Query.messages JSON shape)
        const senderQ = await client.query(
          `SELECT row_to_json(u.*) AS sender_json FROM users u WHERE id=$1 LIMIT 1`,
          [author_id]
        );

        const readersQ = await client.query(
          `
          SELECT row_to_json(u.*) AS user_json
          FROM message_receipts r
          JOIN users u ON u.id=r.user_id
          WHERE r.message_id=$1 AND r.read_at IS NOT NULL
          `,
          [msg.id]
        );

        const cntQ = await client.query(
          `
          SELECT COUNT(*)::int AS c
          FROM message_receipts
          WHERE message_id=$1 AND read_at IS NOT NULL
          `,
          [msg.id]
        );

        const myRecQ = await client.query(
          `
          SELECT delivered_at, read_at, (read_at IS NOT NULL) AS is_read
          FROM message_receipts
          WHERE message_id=$1 AND user_id=$2
          `,
          [msg.id, author_id]
        );
        const mr = myRecQ.rows[0] || {};

        const createdISO = new Date(msg.created_at).toISOString();

        const myReceipt = {
          deliveredAt: mr?.delivered_at
            ? new Date(mr.delivered_at).toISOString()
            : createdISO,
          readAt: mr?.read_at ? new Date(mr.read_at).toISOString() : null,
          isRead: !!mr?.is_read,
        };

        return {
          inserted: true,
          existingId: null,
          fullMessage: {
            id: msg.id,
            chat_id: msg.chat_id,
            sender: senderQ.rows[0]?.sender_json ?? null,
            type: String(msg.message_type || "").trim() || messageType,
            text: msg.text || "",
            location: msg.location_json ?? normalizedLocation,
            created_at: createdISO,
            to_user_ids: cleanTo,

            images: imagesSafe,            // ✅ ไม่เป็น null แน่นอน

            audio: audioSafe,

            myReceipt,
            readers: readersQ.rows.map((r: any) => r.user_json).filter(Boolean),
            readersCount: Number(cntQ.rows[0]?.c || 0),
            is_deleted: false,
            deleted_at: null,

            reply_to_id: msg.reply_to_id ?? null,  // ✅ payload มี reply_to_id
            reply_to: replyTo,
          },
        };
      });

      let fullMessage = result.fullMessage ?? null;
      const wasInserted = !!result.inserted;

      if (!fullMessage && result.existingId) {
        fullMessage = await hydrateMessageById(result.existingId);
      }

      if (!fullMessage) {
        throw new Error("Cannot load message payload");
      }

      if (!wasInserted) {
        return fullMessage;
      }

      // ===== Step 3: publish realtime =====
      const targetUserIds = [...cleanTo, author_id]; // คนรับทุกคน + คนส่งเอง (จะใช้เช็คว่า tab ไหนเปิดอยู่)

      await publishRealtimeHint(topicChat(fullMessage.chat_id), {
        messageAdded: fullMessage, // ✅ รูปแบบเดียวกับที่ return ให้ client
        // routing data ของ `messageAdded` — `apps/ws` ต่อฐานข้อมูลไม่ได้ จึงตัดสินผู้รับจาก
        // สิ่งที่ publisher แนบมาเท่านั้น (รูปเดียวกับ `messageDeletedAudience`) ·
        // `fullMessage.to_user_ids` ตัดผู้ส่งออกไปแล้ว ถ้าใช้ตัวนั้นเป็นผู้รับ แท็บที่สอง
        // ของคนส่งเองจะไม่เห็นข้อความที่ตัวเองเพิ่งส่ง
        messageAddedAudience: targetUserIds.map((id) => String(id)),
      });
      await publishRealtimeHint(INCOMING_MESSAGE, {
        incomingMessage: fullMessage,
        targetUserIds,
      });

      // ===== Step 4: push notification (Android FCM) =====
      // Do not block the mutation on push failures.
      void (async () => {
        try {
          const projectId = process.env.FCM_PROJECT_ID;
          const clientEmail = process.env.FCM_CLIENT_EMAIL;
          const privateKey = process.env.FCM_PRIVATE_KEY;

          if (!projectId || !clientEmail || !privateKey) {
            if (isDev) console.warn("[FCM] missing env, skip push");
            return;
          }

          // recipients are cleanTo (sender removed), filtered by per-chat notification setting
          const pushEnabledRows = cleanTo.length
            ? (
                await query(
                  `
                  SELECT cm.user_id
                  FROM chat_members cm
                  JOIN users u ON u.id = cm.user_id
                  WHERE cm.chat_id = $1
                    AND cm.user_id = ANY($2::uuid[])
                    AND COALESCE(cm.notifications_enabled, true) = true
                    AND COALESCE(u.notifications_enabled, true) = true
                  `,
                  [chat_id, cleanTo]
                ).catch(() => ({ rows: [] as any[] }))
              ).rows
            : [];

          const pushEnabledRecipients = new Set(
            pushEnabledRows.map((r: any) => String(r.user_id))
          );

          for (const recipientUserId of cleanTo) {
            // If sender somehow appears, skip
            if (String(recipientUserId) === String(author_id)) continue;
            if (!pushEnabledRecipients.has(String(recipientUserId))) continue;

            // total unread for this user (badge)
            const { rows } = await query(
              `SELECT COALESCE(SUM(unread_count), 0)::BIGINT AS c FROM chat_unread_counts WHERE user_id=$1`,
              [recipientUserId]
            ).catch(() => ({ rows: [] as any[] }));
            const unreadTotal = Number(rows[0]?.c || 0);

            const tokens = await listActiveFcmTokens(recipientUserId);
            if (!tokens.length) continue;

            const senderName = String(fullMessage?.sender?.name || "").trim() || "New message";
            const previewText = String(fullMessage?.text || "").trim();
            const hasImages = Array.isArray((fullMessage as any)?.images) && (fullMessage as any).images.length > 0;
            const hasAudio = !!(fullMessage as any)?.audio;
            const preview = previewText || (hasAudio ? "🎤 Voice message" : hasImages ? "ส่งรูปภาพมา" : "ส่งข้อความมา");
            const deepLink = `jachoei://chat/${fullMessage.chat_id}`;
            const webUrl = `${process.env.NEXT_PUBLIC_WEB_URL || process.env.NEXT_PUBLIC_WEB_BASE || "https://jachoei.com"}/chat/${fullMessage.chat_id}`;
            const timestamp = String(fullMessage?.created_at || new Date().toISOString());

            for (const token of tokens) {
              const resp = await sendFcmChatPush(
                {
                  projectId,
                  clientEmail,
                  privateKey,
                },
                {
                  token,
                  notification: { title: senderName, body: preview },
                  data: {
                    type: "chat_message",
                    conversationId: String(fullMessage.chat_id),
                    messageId: String(fullMessage.id),
                    senderId: String(author_id),
                    senderName,
                    preview,
                    unreadCount: unreadTotal,
                    deepLink,
                    webUrl,
                    timestamp,
                  },
                  android: {
                    channelId: "chat_messages",
                    collapseKey: `chat_${fullMessage.chat_id}`,
                    tag: String(fullMessage.chat_id),
                  },
                }
              );

              if (!resp.ok) {
                // Invalid / unregistered token -> deactivate
                const errCode = (resp as any)?.body?.error?.status;
                const msg = (resp as any)?.body?.error?.message;
                const isInvalid =
                  errCode === "NOT_FOUND" ||
                  /UNREGISTERED|registration token is not a valid FCM registration token/i.test(String(msg || ""));
                if (isInvalid) {
                  await deactivateDevicePushToken(recipientUserId, token).catch(() => {});
                }
              }
            }
          }
        } catch (e) {
          if (isDev) console.warn("[FCM] push send failed", sanitizeLogValue(e));
        }
      })();

      console.info("[sendMessage][fullMessage] :", fullMessage);

      return fullMessage;
    },
    registerPushToken: async (_: any, { input }: any, ctx: any) => {
      const { author_id } = requireAuth(ctx);
      const platform = String(input?.platform || "").trim().toLowerCase();
      if (platform !== "android") throw new Error("Only android is supported");

      return upsertDevicePushToken(String(author_id), {
        platform: "android",
        fcmToken: String(input?.fcmToken || ""),
        deviceId: input?.deviceId ?? null,
        appVersion: input?.appVersion ?? null,
        locale: input?.locale ?? null,
      });
    },

    unregisterPushToken: async (_: any, { fcmToken }: any, ctx: any) => {
      const { author_id } = requireAuth(ctx);
      return deactivateDevicePushToken(String(author_id), String(fcmToken || ""));
    },
    upsertUser: async (_: any, { id, data }: { id?: string, data: any }, ctx:any) => {
      // gate: platform admin ทุกร้าน · Administrator ร้านตัวเอง · role ที่มี user.manage (Manager)
      const gate = await requireUserAdmin(ctx, "user.manage");
      const { platform, tenantId } = gate;
      const author_id = String(requireAuth(ctx).author_id);

      // ไม่ log `ctx` ทั้งก้อน — ข้างในมี admin session object
      console.log("[Mutation] upsertUser :", author_id, { id, platform });

      // 2️⃣ ทำความสะอาดข้อมูล
      const name = (data.name ?? '').trim();
      // GraphQL distinguishes an omitted optional field from an explicit null.
      // An edit that only changes a role/password must preserve existing contact data.
      const avatar = data.avatar;
      const phone = data.phone;
      if (!name) throw new GraphQLError("name is required");
      const emailResult = data.email ? validateEmail(String(data.email)) : null;
      if (!id && (!emailResult || !emailResult.ok)) throw new GraphQLError("valid email is required");
      const email = emailResult?.ok ? emailResult.value : null;
      const rawPassword = data.password === undefined || data.password === null
        ? null
        : String(data.password);
      if (!id && !rawPassword) throw new GraphQLError("password is required");
      const passwordResult = rawPassword ? validateNewPassword(rawPassword) : null;
      if (passwordResult && !passwordResult.ok) {
        throw new GraphQLError("Invalid password", { extensions: { code: "BAD_USER_INPUT" } });
      }
      // Hash only on the trusted server. A client-supplied bcrypt hash is a
      // replayable credential and bypasses password validation.
      const passwordHash = passwordResult?.ok ? await bcrypt.hash(passwordResult.value, 10) : null;

      // ✅ ใช้ transaction wrapper เพื่อ ensure COMMIT/ROLLBACK และ SET LOCAL app.editor_id
      const { revisionId, result } = await runInTransaction(author_id, async (client) => {
        let resultUser = null;
        const target = id
          ? await requireManageableTarget(ctx, gate, String(id), client, true)
          : null;
        const resolvedRole = await resolveAssignableRole(
          ctx,
          gate,
          { role_id: data.role_id, role: data.role },
          id
            ? { unchangedSelfRoleName: target?.id === gate.actorId ? target.role ?? undefined : undefined }
            : { fallbackName: "Subscriber" },
          client
        );
        const roleId = resolvedRole?.roleId ?? null;

        if (target?.tenant_id && !target.is_platform_admin && target.role === "Administrator" &&
            resolvedRole && resolvedRole.roleName !== "Administrator") {
          await assertAdministratorRemains(client, target.tenant_id, [target.id]);
        }

        if (id) {
          if (String(id) === gate.actorId && !platform && !gate.isSuper &&
              resolvedRole && resolvedRole.roleName !== target?.role) {
            throw new GraphQLError("เปลี่ยนบทบาทของตัวเองไม่ได้", {
              extensions: { code: "FORBIDDEN", http: { status: 403 } },
            });
          }
          // 🧩 UPDATE: อัปเดต password_hash เฉพาะเมื่อส่งมา
          // Prefer role_id, but keep role for backward compatibility (triggers will sync)
          const updateFields: string[] = [];
          const updateValues: any[] = [];
          let paramIndex = 1;

          updateFields.push(`name = $${paramIndex}`);
          updateValues.push(name);
          paramIndex++;

          if (avatar !== undefined) {
            updateFields.push(`avatar = $${paramIndex}`);
            updateValues.push(avatar);
            paramIndex++;
          }

          if (phone !== undefined) {
            updateFields.push(`phone = $${paramIndex}`);
            updateValues.push(phone);
            paramIndex++;
          }

          // เขียนเฉพาะ `role_id` — เลิกเขียน `role` เป็น text (trigger sync ชื่อให้เองอยู่แล้ว)
          // path text เป็นทางเดียวที่ทำให้เกิด role ใหม่ในตารางกลางโดยไม่ตั้งใจ
          if (roleId) {
            updateFields.push(`role_id = $${paramIndex}`);
            updateValues.push(roleId);
            paramIndex++;
          }

          if (passwordHash) {
            updateFields.push(`password_hash = $${paramIndex}`);
            updateValues.push(passwordHash);
            paramIndex++;
          }

          const roleChanged = Boolean(resolvedRole && target?.role !== resolvedRole.roleName);
          if (roleChanged || passwordHash) {
            updateFields.push(`admin_session_version = admin_session_version + 1`);
          }

          updateValues.push(id); // WHERE id = $n
          let whereClause = `id = $${paramIndex}`;
          // non-platform แก้ได้เฉพาะ user ในร้านตัวเอง (กันแก้ข้ามร้าน)
          if (!platform) {
            updateValues.push(tenantId);
            whereClause += ` AND tenant_id = $${paramIndex + 1}`;
          }

          const { rows } = await client.query(
            `UPDATE users SET ${updateFields.join(', ')} WHERE ${whereClause} RETURNING *`,
            updateValues
          );

          resultUser = rows[0] || null;

          if (resultUser) {
            await addLog(
              "info",
              "user-update",
              "User profile updated",
              { userId: resultUser.id, editorId: author_id, roleId }
            );
          }
        } else {
          // 🧩 INSERT: ต้องมี email
          if (!email || !passwordHash) throw new GraphQLError("email and password are required");

          // user ใหม่สังกัดร้านของผู้สร้าง (platform admin ระบุ tenant อื่นได้)
          const newTenantId = platform && data.tenant_id ? String(data.tenant_id) : tenantId;
          // เกิน quota staff ของแพ็กเกจร้าน → ปฏิเสธ (platform admin ไม่ถูกจำกัด)
          if (!platform) await enforceUserQuota(newTenantId, client);

          // `roleId` มีค่าเสมอตรงนี้ — `resolveAssignableRole()` fallback เป็น 'Subscriber'
          // ให้แล้วถ้าไม่ได้ระบุมา (และ throw ถ้าชื่อ role ไม่มีจริง) จึงไม่มี path ที่เขียน
          // `role` เป็น text อีก
          const { rows } = await client.query(
            `INSERT INTO users (name, avatar, phone, email, role_id, password_hash, tenant_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
            [name, avatar ?? null, phone ?? null, email, roleId, passwordHash, newTenantId]
          );
          resultUser = rows[0] || null;

          if (resultUser) {
            await addLog(
              "info",
              "upsert-user", 
              "Upsert User",
              { userId: resultUser.id, roleId }
            );
          }
        }

        if (resultUser?.id) {
          await auditUserChangeInTx(
            client, resultUser.tenant_id ?? tenantId, author_id,
            id ? "user.update" : "user.create", String(resultUser.id),
            { role: resolvedRole?.roleName ?? null, passwordChanged: Boolean(passwordHash) }
          );
        }
        return { user: resultUser, roleName: resolvedRole?.roleName ?? null };
      });

      const resultUser = result.user;

      return resultUser;
    },
    uploadAvatar: async (_: any, { user_id, file }: { user_id: string, file: Promise<GraphQLUploadFile> }, ctx: any) => {
      // const { author_id, scope, isAuthenticated } = requireAuth(ctx);
      const auth =  requireAuth(ctx);
      if (!auth.isAuthenticated || !auth.author_id) {
        throw new Error("Unauthenticated");
      }
      const gate = await requireUserAdmin(ctx, "user.manage");
      const { platform, tenantId } = gate;
      const author_id = String(auth.author_id);

      console.log("[Mutation] uploadAvatar :", author_id);

      // Self-edit still needs a tenant match (notably during platform drill-down).
      await requireManageableTarget(ctx, gate, String(user_id), undefined, true);

      const uploaded: { row: StoredFileRow | null } = { row: null };
      try {
        const { result } = await runInTransaction(author_id, async (client) => {
          // Repeat the row guard under lock. The target may have been promoted
          // after the early UX check but before this transaction started.
          const target = await requireManageableTarget(ctx, gate, String(user_id), client, true);
          const f = await file; // { filename, mimetype, encoding, createReadStream }

          const ext = path.extname(f.filename || f.fileName || "");
          const renameTo = `avatar-${user_id}${ext || ""}`;

          const row = await persistUploadStream(f, renameTo, {
            visibility: "public",
            tenantId: platform ? null : tenantId,
            ownerUserId: String(user_id),
            maxBytes: 5 * 1024 * 1024,
            allowedMimeTypes: SAFE_IMAGE_UPLOAD_MIME_TYPES,
          });
          uploaded.row = row;

          const avatarUrl = buildFileUrlById(row.id);

          const updateRes = platform
            ? await client.query(`UPDATE users SET avatar=$1 WHERE id=$2`, [avatarUrl, user_id])
            : await client.query(`UPDATE users SET avatar=$1 WHERE id=$2 AND tenant_id=$3`, [avatarUrl, user_id, tenantId]);
          if (updateRes.rowCount !== 1) {
            throw new GraphQLError("user not found in current tenant", {
              extensions: { code: "NOT_FOUND" },
            });
          }

          await auditUserChangeInTx(client, target.tenant_id ?? tenantId, author_id,
            "user.avatar", String(user_id), { fileId: row.id });

          await addLog("info", "upload-avatar", "Upload avatar", {
            userId: user_id,
            fileId: row.id,
          });

          return avatarUrl;
        });

        return result;
      } catch (error) {
        // Storage/file metadata is written outside the user transaction. If the
        // account write or audit rolls back, remove only this new orphan.
        if (uploaded.row) {
          try {
            const removed = await query(`DELETE FROM files WHERE id = $1 AND owner_user_id = $2`,
              [uploaded.row.id, String(user_id)]);
            if (removed.rowCount === 1) await deleteStoredFile(uploaded.row.relpath);
          } catch (cleanupError) {
            console.error("[uploadAvatar] orphan cleanup failed:", sanitizeLogValue(cleanupError));
          }
        }
        throw error;
      }
    },
    deleteUser: async (_: any, { id }: { id: string }, ctx: any) => {
      // gate: platform admin ลบได้ทุกร้าน · Administrator ร้านตัวเอง · role ที่มี user.manage
      const gate = await requireUserAdmin(ctx, "user.manage");
      const { platform, tenantId } = gate;
      const author_id = String(requireAuth(ctx).author_id);

      // ห้ามลบบัญชีตัวเอง — ไม่งั้น Administrator คนสุดท้ายของร้าน (หรือ platform admin เอง)
      // ลบตัวเองแล้วล็อกทุกคนออกจากร้าน/แพลตฟอร์มไปเลย ไม่มีใครกู้คืนได้ผ่าน UI
      if (String(id) === author_id) {
        throw new GraphQLError("ลบบัญชีของตัวเองไม่ได้", {
          extensions: { code: "BAD_USER_INPUT", http: { status: 400 } },
        });
      }

      console.log("[Mutation] deleteUser:", id, author_id, { platform });

      const { revisionId, result } = await runInTransaction(author_id, async (client) => {
        const target = await requireManageableTarget(ctx, gate, String(id), client);
        if (target.tenant_id && !target.is_platform_admin && target.role === "Administrator") {
          await assertAdministratorRemains(client, target.tenant_id, [target.id]);
        }
        // Reassignment and deletion are atomic: a failed delete must not leave
        // conversations moved as a partial side effect.
        if (target.tenant_id) {
          await assertNoActiveStaffAssignments(client, target.tenant_id, id);
          await reassignStaffConversations(target.tenant_id, id, client);
        }
        const res = platform
          ? await client.query(`DELETE FROM users WHERE id=$1`, [id])
          : await client.query(`DELETE FROM users WHERE id=$1 AND tenant_id=$2`, [id, tenantId]);
        const ok = res.rowCount === 1;

        if (ok) {
          await auditUserChangeInTx(client, target.tenant_id ?? tenantId, author_id,
            "user.delete", String(id), { role: target.role });
          await addLog('info', 'user-delete', 'User deleted', {
            deletedId: id,
            author_id,
          });
        }

        return { ok, role: target.role };
      }).catch(explainUserDeleteFailure);

      return result.ok;
    },
    deleteUsers: async (_: any, { ids }: { ids: string[] }, ctx: any) => {
      // gate: platform admin ลบได้ทุกร้าน · Administrator ร้านตัวเอง · role ที่มี user.manage
      const gate = await requireUserAdmin(ctx, "user.manage");
      const { platform, tenantId } = gate;
      const author_id = String(requireAuth(ctx).author_id);

      console.log("[Mutation] deleteUsers :", author_id, { platform });

      if (!ids || ids.length === 0) return false;

      const uuidPattern =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      if (ids.length > 100 || ids.some((i) => !uuidPattern.test(i) || String(i) === author_id)) {
        throw new GraphQLError("รายการผู้ใช้ที่เลือกไม่ถูกต้องหรือมีบัญชีของตัวเอง", {
          extensions: { code: "BAD_USER_INPUT", http: { status: 400 } },
        });
      }
      const uuidIds = [...new Set(ids)].sort();

      if (uuidIds.length === 0) return false;

      const { revisionId, result } = await runInTransaction(author_id, async (client) => {
        const targets = await requireManageableTargets(ctx, gate, uuidIds, client);
        if (targets.length === 0) return { ok: false, ids: [] as string[] };
        const deletableIds = targets.map((t) => t.id);

        const administratorIdsByTenant = new Map<string, string[]>();
        for (const target of targets) {
          if (target.tenant_id && !target.is_platform_admin && target.role === "Administrator") {
            administratorIdsByTenant.set(target.tenant_id,
              [...(administratorIdsByTenant.get(target.tenant_id) ?? []), target.id]);
          }
        }
        for (const tenant of [...administratorIdsByTenant.keys()].sort()) {
          await assertAdministratorRemains(client, tenant, administratorIdsByTenant.get(tenant)!);
        }

        for (const t of targets) {
          if (t.tenant_id) {
            await assertNoActiveStaffAssignments(client, t.tenant_id, t.id);
            await reassignStaffConversations(t.tenant_id, t.id, client, deletableIds);
          }
        }
        const res = platform
          ? await client.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [deletableIds])
          : await client.query(`DELETE FROM users WHERE id = ANY($1::uuid[]) AND tenant_id=$2`, [deletableIds, tenantId]);

        const affected = res.rowCount ?? 0; // กัน null ที่นี่

        if (affected > 0) {
          const byTenant = new Map<string, string[]>();
          for (const target of targets) {
            const scope = target.tenant_id ?? tenantId;
            byTenant.set(scope, [...(byTenant.get(scope) ?? []), target.id]);
          }
          for (const [scope, deletedIds] of byTenant) {
            await auditUserChangeInTx(client, scope, author_id,
              "user.delete_bulk", deletedIds.join(","), { ids: deletedIds, count: deletedIds.length });
          }
          await addLog(
            "info",
            "user-delete",
            `Deleted ${affected} user(s)`,
            { userId: author_id, deletedIds: deletableIds }
          );
        }

        return { ok: affected > 0, ids: deletableIds };
      }).catch(explainUserDeleteFailure);

      return result.ok;
    },
    updateMyProfile: async (_:any, { data }:{ data: { name?: string, avatar?: string, phone?: string }}, ctx:any) => {
      // const { author_id, scope, isAuthenticated } = requireAuth(ctx);
      const auth =  requireAuth(ctx);
      if (!auth.isAuthenticated || !auth.author_id) {
        throw new Error("Unauthenticated");
      }
      const author_id = String(auth.author_id);

      console.log("[Mutation] updateMyProfile :", author_id, { fields: Object.keys(data) });

      const { revisionId, result } = await runInTransaction(author_id, async (client, ctx) => {
        const { rows } = await client.query(
          `UPDATE users SET 
              name   = COALESCE($1, name),
              avatar = COALESCE($2, avatar),
              phone  = COALESCE($3, phone),
              updated_at = NOW()
          WHERE id = $4
          RETURNING *`,
          [data.name ?? null, data.avatar ?? null, data.phone ?? null, author_id]
        );

        return rows[0];
      });

      // ✅ log event หลัง transaction สำเร็จ
      await addLog(
        'info',
        'user-update-profile',
        'User updated profile',
        { userId: author_id, changed: Object.keys(data) }
      );

      return result;
    },
    renameChat: async (_:any, { chat_id, name }:{chat_id:string, name?:string}, ctx:any) => {
      // const { author_id, scope, isAuthenticated } = requireAuth(ctx); // ✅ ตรวจสิทธิ์
      const auth =  requireAuth(ctx);
      if (!auth.isAuthenticated || !auth.author_id) {
        throw new Error("Unauthenticated");
      }
      const author_id = String(auth.author_id);


      const { revisionId, result } = await runInTransaction(author_id, async (client, ctx) => {
        const renamed = await client.query(
          `UPDATE chats c
              SET name = $1
            WHERE c.id = $2
              AND EXISTS (
                SELECT 1 FROM chat_members cm
                 WHERE cm.chat_id = c.id AND cm.user_id = $3
              )
          RETURNING c.id`,
          [name || null, chat_id, author_id]
        );
        if (!renamed.rowCount) {
          throw new GraphQLError("Chat membership required", {
            extensions: { code: "FORBIDDEN", http: { status: 403 } },
          });
        }

        await addLog('info', 'chat-rename', 'Chat renamed', {
          chatId: chat_id,
          userId: author_id,
          newName: name || null,
        });

        return true;
      });

      return result;
    },
    deleteChat: async (_:any, { chat_id }:{chat_id:string}, ctx:any) => {
      // const { author_id, scope, isAuthenticated } = requireAuth(ctx);
      const auth =  requireAuth(ctx);
      if (!auth.isAuthenticated || !auth.author_id) {
        throw new Error("Unauthenticated");
      }
      const author_id = String(auth.author_id);

      const { revisionId, result } = await runInTransaction(author_id, async (client, ctx) => {
        const { rows: [chat] } = await client.query(
          `SELECT is_undeletable
             FROM chats
            WHERE id = $1 AND created_by = $2
            FOR UPDATE`,
          [chat_id, author_id]
        );
        if (!chat) {
          throw new GraphQLError("Only the chat creator can delete this chat", {
            extensions: { code: "FORBIDDEN", http: { status: 403 } },
          });
        }
        if (chat?.is_undeletable) {
          throw new Error("ไม่สามารถลบ chat นี้ได้");
        }

        await client.query(`DELETE FROM chats WHERE id = $1`, [chat_id]);

        await addLog(
          "info",
          "chat-delete",
          `User ${author_id} deleted chat ${chat_id}`,
          { author_id, chatId: chat_id }
        );

        return true;
      });

      return result;
    },
    updateMyChatSettings: async (
      _: any,
      {
        chat_id,
        is_muted,
        notifications_enabled,
      }: {
        chat_id: string;
        is_muted?: boolean | null;
        notifications_enabled?: boolean | null;
      },
      ctx: any
    ) => {
      const { author_id } = requireAuth(ctx);

      const { revisionId, result } = await runInTransaction(
        String(author_id),
        async (client, txCtx) => {
          const { rows } = await client.query(
            `
            UPDATE chat_members
            SET
              is_muted = COALESCE($3::boolean, is_muted),
              notifications_enabled = COALESCE($4::boolean, notifications_enabled)
            WHERE chat_id = $1 AND user_id = $2
            RETURNING
              COALESCE(is_muted, false) AS is_muted,
              COALESCE(notifications_enabled, true) AS notifications_enabled
            `,
            [chat_id, author_id, is_muted ?? null, notifications_enabled ?? null]
          );

          if (!rows[0]) {
            throw new Error("Chat membership not found");
          }

          await addLog("info", "chat-settings", "User updated chat settings", {
            userId: String(author_id),
            chatId: chat_id,
            is_muted: rows[0].is_muted,
            notifications_enabled: rows[0].notifications_enabled,
          });

          return {
            is_muted: !!rows[0].is_muted,
            notifications_enabled: !!rows[0].notifications_enabled,
          };
        }
      );

      return result;
    },
    markMessageRead: async (_:any, { message_id }:{ message_id:string }, ctx:any) => {
      // const { author_id, scope, isAuthenticated } = requireAuth(ctx);
      const auth =  requireAuth(ctx);
      if (!auth.isAuthenticated || !auth.author_id) {
        throw new Error("Unauthenticated");
      }
      const author_id = String(auth.author_id);

      console.log("[Mutation] markMessageRead :", message_id, "by", author_id);

      const { revisionId, result } = await runInTransaction(author_id, async (client, ctx) => {
        await client.query(
          `UPDATE message_receipts
            SET read_at = COALESCE(read_at, NOW())
          WHERE message_id = $1 AND user_id = $2`,
          [message_id, author_id]
        );

        await addLog(
          "info",                  // ระดับ log
          "message-read",          // หมวดหมู่
          "User marked message as read", // ข้อความหลัก
          { userId: author_id, messageId: message_id } // meta เพิ่มเติม
        );

        return true;
      });

      return result;
    },
    markChatReadUpTo: async (_:any, { chat_id, cursor }:{ chat_id:string, cursor:string }, ctx:any) => {
      // 1️⃣ ตรวจสอบสิทธิ์ผู้ใช้
      // const { author_id, scope, isAuthenticated } = requireAuth(ctx);
      const auth =  requireAuth(ctx);
      if (!auth.isAuthenticated || !auth.author_id) {
        throw new Error("Unauthenticated");
      }
      const author_id = String(auth.author_id);

      console.log('[Mutation] markChatReadUpTo :', author_id, chat_id, cursor);

      // 2️⃣ ทำงานใน transaction
      const { revisionId, result } = await runInTransaction(author_id, async (client, ctx) => {
        await client.query(
          `
          UPDATE message_receipts r
            SET read_at = COALESCE(r.read_at, NOW())
            FROM messages m
          WHERE r.message_id = m.id
            AND r.user_id = $1
            AND m.chat_id = $2
            AND m.created_at <= ($3::timestamptz + interval '1 millisecond')
          `,
          [author_id, chat_id, cursor]
        );

        // 3️⃣ log ลงระบบ
        await addLog(
          'info',
          'chat-read',
          'User marked chat messages as read',
          { userId: author_id, chatId: chat_id, cursor }
        );

        return true;
      });

      return result;
    },
    deleteMessage: async (_:any, { message_id }:{ message_id:string }, ctx:any) => {
      // const { author_id, scope, isAuthenticated } = requireAuth(ctx);
      const auth =  requireAuth(ctx);
      if (!auth.isAuthenticated || !auth.author_id) {
        throw new Error("Unauthenticated");
      }
      const author_id = String(auth.author_id);
      console.log("[Mutation] deleteMessage :", author_id);

      let deletedChatId: string | null = null;
      const { revisionId, result } =  await runInTransaction(author_id, async (client, ctx) => {
        const { rows } = await client.query(
          `SELECT id, chat_id, sender_id, deleted_at
             FROM messages
            WHERE id = $1 AND sender_id = $2
            LIMIT 1
            FOR UPDATE`,
          [message_id, author_id]
        );
        const msg = rows[0];
        if (!msg) return false;

        // 3️⃣ ลบ (soft delete)
        const { rowCount } = await client.query(
          `UPDATE messages SET deleted_at = NOW() WHERE id=$1 AND deleted_at IS NULL`,
          [message_id]
        );

        if (!rowCount) {
          console.warn(`[deleteMessage] message already deleted: ${message_id}`);
          return false;
        }

        deletedChatId = String(msg.chat_id);

        // 4️⃣ บันทึก log
        await addLog(
          'info',
          'message-delete',
          'User deleted message',
          { userId: author_id, messageId: message_id, chatId: msg.chat_id }
        );

        return true;
      });

      // Redis I/O must happen only after commit. This legacy signal is still best effort;
      // durable community delivery needs its own non-BMS POS+ outbox design.
      if (result && deletedChatId) {
        // ผู้รับต้องเดินทางไปกับ event เพราะ `apps/ws` ต่อฐานข้อมูลไม่ได้ — ถ้าไม่ส่งไป
        // ตัวกรองฝั่ง subscription จะไม่มีอะไรให้ตัดสิน แล้วต้องยิงให้ทุกคนที่ subscribe
        // ฟิลด์นี้ไม่เคยถึง client: resolver ของ subscription คืนเฉพาะ id ตาม SDL เดิม
        const { rows: memberRows } = await query(
          `SELECT user_id FROM chat_members WHERE chat_id = $1`,
          [deletedChatId],
        );
        await publishRealtimeHint(topicChat(deletedChatId), {
          messageDeleted: message_id,
          messageDeletedAudience: memberRows.map((row: any) => String(row.user_id)),
        });
      }

      return result;
    },
    deleteFile: async (_: any, { id }: { id: string }, ctx: any) => {
      // const { author_id, scope, isAuthenticated } = requireAuth(ctx);
      const auth =  requireAuth(ctx);
      if (!auth.isAuthenticated || !auth.author_id) {
        throw new Error("Unauthenticated");
      }
      await requirePlatformOnly(ctx);
      const author_id = String(auth.author_id);
      const fileId = Number.parseInt(String(id), 10);
      if (!Number.isSafeInteger(fileId) || fileId <= 0) return false;

      console.log("[Mutation] deleteFile :", { id, author_id });

      const { revisionId, result } =  await runInTransaction(author_id, async (client, ctx) => {
        const res = await client.query(
          `UPDATE files
              SET deleted_at = NOW(), updated_at = NOW()
            WHERE id = $1 AND deleted_at IS NULL`,
          [fileId]
        );

        if (res.rowCount === 1) {
          await addLog(
            "info",
            "file-delete",
            "User deleted a file",
            { author_id, fileId: id }
          );
          return true;
        } else {
          return false;
        }
      });


      return result;
    },
    deleteFiles: async (_: any, { ids }: { ids: string[] }, ctx: any) => {
      // const { author_id, scope, isAuthenticated } = requireAuth(ctx);
      const auth =  requireAuth(ctx);
      if (!auth.isAuthenticated || !auth.author_id) {
        throw new Error("Unauthenticated");
      }
      await requirePlatformOnly(ctx);
      const author_id = String(auth.author_id);

      console.log("[Mutation] deleteFiles :", ids, "by", author_id);

      if (!ids?.length) return false;

      const intIds = ids
        .map((n) => parseInt(String(n), 10))
        .filter((n) => Number.isSafeInteger(n) && n > 0);

      if (!intIds.length) return false;

      const { revisionId, result } =  await runInTransaction(author_id, async (client, ctx) => {
        const res = await client.query(
          `UPDATE files
              SET deleted_at = NOW(), updated_at = NOW()
            WHERE id = ANY($1::int[]) AND deleted_at IS NULL`,
          [intIds]
        );

        // rowCount: number | null → ใช้ ?? 0 ป้องกัน null
        const deleted = (res.rowCount ?? 0) > 0;

        if (deleted) {
          await addLog(
            "info",
            "file-delete",
            "User deleted files",
            { author_id, ids: intIds }
          );
        }

        return deleted;
      });


      return result;
    },
    renameFile: async (_: any, { id, name }: { id: string, name: string }, ctx: any) => {
      // const { author_id, scope, isAuthenticated } = requireAuth(ctx); // ✅ ตรวจสิทธิ์ก่อน
      const auth =  requireAuth(ctx);
      if (!auth.isAuthenticated || !auth.author_id) {
        throw new Error("Unauthenticated");
      }
      await requirePlatformOnly(ctx);
      const author_id = String(auth.author_id);
      const fileId = Number.parseInt(String(id), 10);
      const safeName = String(name || "").normalize("NFKC").trim();
      if (
        !Number.isSafeInteger(fileId) ||
        fileId <= 0 ||
        !safeName ||
        safeName.length > 180 ||
        /[\u0000-\u001f\u007f]/.test(safeName)
      ) return false;
      console.log("[Mutation] renameFile by:", author_id);

      // ✅ ใช้ transaction helper
      const { revisionId, result } =  await runInTransaction(author_id, async (client, ctx) => {
        const res = await client.query(
          `UPDATE files 
             SET original_name = $1, updated_at = NOW()
           WHERE id = $2 AND deleted_at IS NULL`,
          [safeName, fileId]
        );

        return res.rowCount === 1;
      });

      // ✅ บันทึก log หลัง commit
      if (result) {
        await addLog(
          'info',
          'file-rename',
          'User renamed a file',
          { author_id, fileId, newName: safeName }
        );
      }

      return result;
    },
    toggleBookmark: async (_: any, { postId }: { postId: string }, ctx: any) => {
      // const { author_id, scope, isAuthenticated } = requireAuth(ctx);

      const auth =  requireAuth(ctx);
      if (!auth.isAuthenticated || !auth.author_id) {
        throw new Error("Unauthenticated");
      }
      const author_id = String(auth.author_id);

      const start = Date.now();

      console.log("[toggleBookmark] :: ", author_id, postId);

      // ✅ ทำงานใน transaction
      const { revisionId, result } = await runInTransaction(author_id, async (client, ctx) => {
        // ตรวจว่ามี bookmark อยู่แล้วไหม
        const { rowCount: exists } = await client.query(
          `SELECT 1 FROM bookmarks WHERE post_id = $1 AND user_id = $2`,
          [postId, author_id]
        );

        if (exists) {
          // ถ้ามี → ลบออก
          await client.query(
            `DELETE FROM bookmarks WHERE post_id = $1 AND user_id = $2`,
            [postId, author_id]
          );
        } else {
          // ถ้ายังไม่มี → เพิ่มใหม่
          await client.query(
            `INSERT INTO bookmarks (post_id, user_id)
             VALUES ($1, $2)
             ON CONFLICT (post_id, user_id) DO NOTHING`,
            [postId, author_id]
          );
        }

        // Return final DB truth (protects against races / conflicts)
        const { rowCount: finalExists } = await client.query(
          `SELECT 1 FROM bookmarks WHERE post_id = $1 AND user_id = $2`,
          [postId, author_id]
        );

        return !!finalExists;
      });

      // ✅ publish realtime event AFTER commit only (best-effort)
      try {
        const payload: MyBookmarkStatusChangedPayload = {
          user_id: author_id,
          action: result ? "BOOKMARK" : "UNBOOKMARK",
          target_type: "POST",
          target_id: String(postId),
          bookmarked: !!result,
          updated_at: new Date().toISOString(),
        };

        await publishRealtimeHint(topicMyBookmarkStatusChanged(author_id), {
          myBookmarkStatusChanged: payload,
        });
      } catch (e) {
        console.warn("[toggleBookmark] publish myBookmarkStatusChanged failed", sanitizeLogValue(e));
      }

      // ✅ หลัง transaction commit → addLog สำหรับ external service (optional)
      await addLog(
        'info',
        'bookmark',
        'User toggled bookmark',
        { author_id, postId, isBookmarked: result }
      );

      return {
        status: true,
        isBookmarked: result,
        executionTime: `${((Date.now() - start) / 1000).toFixed(3)}s`,
      };
    },

    bookmark: async (_: any, { postId }: { postId: string }, ctx: any) => {
      const auth = requireAuth(ctx);
      if (!auth.isAuthenticated || !auth.author_id) {
        throw new Error("Unauthenticated");
      }
      const author_id = String(auth.author_id);

      const start = Date.now();

      const { result } = await runInTransaction(author_id, async (client) => {
        await client.query(
          `INSERT INTO bookmarks (post_id, user_id)
           VALUES ($1, $2)
           ON CONFLICT (post_id, user_id) DO NOTHING`,
          [postId, author_id]
        );

        const { rowCount: finalExists } = await client.query(
          `SELECT 1 FROM bookmarks WHERE post_id = $1 AND user_id = $2`,
          [postId, author_id]
        );
        return !!finalExists;
      });

      try {
        const payload: MyBookmarkStatusChangedPayload = {
          user_id: author_id,
          action: result ? "BOOKMARK" : "UNBOOKMARK",
          target_type: "POST",
          target_id: String(postId),
          bookmarked: !!result,
          updated_at: new Date().toISOString(),
        };

        await publishRealtimeHint(topicMyBookmarkStatusChanged(author_id), {
          myBookmarkStatusChanged: payload,
        });
      } catch (e) {
        console.warn("[bookmark] publish myBookmarkStatusChanged failed", sanitizeLogValue(e));
      }

      return {
        status: true,
        isBookmarked: !!result,
        executionTime: `${((Date.now() - start) / 1000).toFixed(3)}s`,
      };
    },

    unbookmark: async (_: any, { postId }: { postId: string }, ctx: any) => {
      const auth = requireAuth(ctx);
      if (!auth.isAuthenticated || !auth.author_id) {
        throw new Error("Unauthenticated");
      }
      const author_id = String(auth.author_id);

      const start = Date.now();

      const { result } = await runInTransaction(author_id, async (client) => {
        await client.query(
          `DELETE FROM bookmarks WHERE post_id = $1 AND user_id = $2`,
          [postId, author_id]
        );

        const { rowCount: finalExists } = await client.query(
          `SELECT 1 FROM bookmarks WHERE post_id = $1 AND user_id = $2`,
          [postId, author_id]
        );
        return !!finalExists;
      });

      const isBookmarked = !!result;

      try {
        const payload: MyBookmarkStatusChangedPayload = {
          user_id: author_id,
          action: isBookmarked ? "BOOKMARK" : "UNBOOKMARK",
          target_type: "POST",
          target_id: String(postId),
          bookmarked: isBookmarked,
          updated_at: new Date().toISOString(),
        };

        await publishRealtimeHint(topicMyBookmarkStatusChanged(author_id), {
          myBookmarkStatusChanged: payload,
        });
      } catch (e) {
        console.warn("[unbookmark] publish myBookmarkStatusChanged failed", sanitizeLogValue(e));
      }

      return {
        status: true,
        isBookmarked,
        executionTime: `${((Date.now() - start) / 1000).toFixed(3)}s`,
      };
    },
    markNotificationRead: async ( _: any, args: { id: string }, ctx: any ) => {
      const { author_id } = requireAuth(ctx);
      const { rows } = await query(
        `
        UPDATE notifications
        SET is_read = TRUE
        WHERE id = $1
          AND user_id = $2
        RETURNING id
        `,
        [args.id, author_id]
      );

      return rows.length > 0;
    },
    setNotificationRead: async (_: any, args: { id: string; isRead: boolean }, ctx: any) => {
      const { author_id } = requireAuth(ctx);
      const { rows } = await query(
        `UPDATE notifications SET is_read = $3
          WHERE id = $1 AND user_id = $2 RETURNING id`,
        [args.id, author_id, args.isRead]
      );
      return rows.length > 0;
    },
    markAllNotificationsRead: async (_: any, __: any, ctx: any) => {
      const { author_id } = requireAuth(ctx);

      await query(
        `
        UPDATE notifications
        SET is_read = TRUE
        WHERE user_id = $1
          AND is_read = FALSE
        `,
        [author_id]
      );

      return true;
    },
    deleteNotification: async (_: any, args: { id: string }, ctx: any) => {
      const { author_id } = requireAuth(ctx);
      const { rows } = await query(
        `DELETE FROM notifications WHERE id = $1 AND user_id = $2 RETURNING id`,
        [args.id, author_id]
      );
      return rows.length > 0;
    },
    addComment: async (_: any, { post_id, content }: any, ctx: any) => {
      // const { author_id, scope, isAuthenticated } = requireAuth(ctx); 

      const auth =  requireAuth(ctx);
      if (!auth.isAuthenticated || !auth.author_id) {
        throw new Error("Unauthenticated");
      }
      const author_id = String(auth.author_id);
      
      const user = await getUserById(author_id); // { id, name, avatar, ... }


      const id = uuidv4();

      // insert comment
      const { rows } = await query(
        `
        INSERT INTO comments (id, post_id, user_id, content)
        VALUES ($1,$2,$3,$4)
        RETURNING *
        `,
        [id, post_id, user.id, content]
      );
      const comment = rows[0];


      // หาเจ้าของโพสต์เพื่อแจ้งเตือน
      const postRes = await query(
        `SELECT id, author_id FROM posts WHERE id = $1`,
        [post_id]
      );
      const post = postRes.rows[0];

      if (post && post.author_id !== user.id) {
        await createNotification({
          user_id: post.author_id,
          type: 'POST_COMMENT',
          title: 'มีคอมเมนต์ใหม่ในโพสต์ของคุณ',
          message: `${user.name}: ${content.substring(0, 80)}`,
          entity_type: 'post',
          entity_id: post_id,
          data: {
            post_id,
            comment_id: comment.id,
            actor_id: user.id,
            actor_name: user.name,
          },
        });
      }

      // 👇 สร้าง object เวอร์ชัน GraphQL ที่มี user + replies
      const gqlComment = {
        ...comment,        // id, post_id, user_id, parent_id, content, created_at, updated_at
        user: {
          id: user.id,
          name: user.name,
          avatar: user.avatar ?? null,
          // ถ้ามี field อื่นใน type User ก็เติมได้
        },
        replies: [] as any[],
      };

      // broadcast subscription → ส่ง object แบบเดียวกับที่ mutation คืน
      await publishRealtimeHint(COMMENT_ADDED, {
        commentAdded: gqlComment,
      });

      // คืนค่า object ที่พร้อม field user + replies
      return gqlComment;
    },
    replyComment: async (_: any, { comment_id, content }: any, ctx: any) => {
      // const { author_id, scope, isAuthenticated } = requireAuth(ctx);

      const auth =  requireAuth(ctx);
      if (!auth.isAuthenticated || !auth.author_id) {
        throw new Error("Unauthenticated");
      }
      const author_id = String(auth.author_id);

      const user = await getUserById(author_id);


      const id = uuidv4();

      const { rows: baseRows } = await query(
        `SELECT * FROM comments WHERE id = $1`,
        [comment_id]
      );
      const parent = baseRows[0];
      if (!parent) throw new Error('Comment not found');

      const { rows } = await query(
        `
        INSERT INTO comments (id, post_id, user_id, parent_id, content)
        VALUES ($1,$2,$3,$4,$5)
        RETURNING *
        `,
        [id, parent.post_id, user.id, comment_id, content]
      );
      const reply = rows[0];

      // noti เหมือนเดิม
      if (parent.user_id !== user.id) {
        await createNotification({
          user_id: parent.user_id,
          type: 'POST_COMMENT_REPLY',
          title: 'มีคนตอบคอมเมนต์ของคุณ',
          message: `${user.name}: ${content.substring(0, 80)}`,
          entity_type: 'comment',
          entity_id: comment_id,
          data: {
            post_id: parent.post_id,
            comment_id,
            reply_id: reply.id,
            actor_id: user.id,
            actor_name: user.name,
          },
        });
      }

      const gqlReply = {
        ...reply,
        user: {
          id: user.id,
          name: user.name,
          avatar: user.avatar ?? null,
        },
        replies: [] as any[], // reply ใหม่ยังไม่มีลูกตัวเอง
      };

      await publishRealtimeHint(COMMENT_ADDED, {
        commentAdded: gqlReply,
      });

      return gqlReply;
    },
    updateComment: async (_: any, { id, content }: any, ctx: any) => {
      const user = ctx.user;
      if (!user) throw new Error('Unauthorized');

      // ตรวจว่าเป็นเจ้าของคอมเมนต์
      const { rows: ownRows } = await query(
        `SELECT * FROM comments WHERE id = $1`,
        [id]
      );
      const c = ownRows[0];
      if (!c) throw new Error('Comment not found');
      if (c.user_id !== user.id) throw new Error('Forbidden');

      const { rows } = await query(
        `
        UPDATE comments
        SET content = $2, updated_at = NOW()
        WHERE id = $1
        RETURNING *
        `,
        [id, content]
      );

      const updated = rows[0];

      await publishRealtimeHint(COMMENT_UPDATED, {
        commentUpdated: updated,
      });

      return updated;
    },
    deleteComment: async (_: any, { id }: any, ctx: any) => {
      const user = ctx.user;
      if (!user) throw new Error('Unauthorized');

      const { rows: ownRows } = await query(
        `SELECT * FROM comments WHERE id = $1`,
        [id]
      );
      const c = ownRows[0];
      if (!c) return false;
      if (c.user_id !== user.id) throw new Error('Forbidden');

      await query(`DELETE FROM comments WHERE id = $1`, [id]);

      // ไม่มี post_id ใน event = ตัวกรองตัดสินอะไรไม่ได้ แล้วทุกคนที่ subscribe
      // โพสต์ไหนก็ตามจะได้รับการลบของทุกโพสต์
      await publishRealtimeHint(COMMENT_DELETED, {
        commentDeleted: id,
        commentDeletedPostId: c.post_id == null ? null : String(c.post_id),
      });

      return true;
    },
    
    reportScamPhone: async (_: any, { input }: any, ctx: any) => {
      const {
        phone,
        category,
        note,
        client_id,
        device_model,
        os_version,
        app_version,
      } = input;


      const auth = requireAuth(ctx);
      if (!auth.isAuthenticated || !auth.author_id) throw new Error("Unauthenticated");
      const author_id = String(auth.author_id);

      const normalized = normalizeTel(phone);
      if (!normalized) throw new Error("Invalid phone");

      const cat = String(category || "SCAM");

      const { result } = await runInTransaction(author_id, async (client: any) => {
        // 1) INSERT -> scam_phone_reports
        //    (มี phone_normalized เป็น NOT NULL ตาม error ที่คุณเจอ)
        await client.query(
          `
          INSERT INTO scam_phone_reports
            (user_id, phone, phone_normalized, category, note, client_id, device_model, os_version, app_version)
          VALUES
            ($1::uuid, $2, $3, $4, $5, $6::uuid, $7, $8, $9)
          `,
          [
            author_id,
            normalized,
            normalized,
            cat,
            note ?? null,
            client_id,
            device_model ?? null,
            os_version ?? null,
            app_version ?? null,
          ]
        );

        // 2) UPSERT -> scam_phones_summary (ตัด source_reports ออก)
        const { rows } = await client.query(
          `
          INSERT INTO scam_phones_summary
            (phone, report_count, last_report_at, risk_level, updated_at)
          VALUES
            ($1, 1, now(), 10, now())
          ON CONFLICT (phone)
          DO UPDATE SET
              report_count   = scam_phones_summary.report_count + 1,
              last_report_at = now(),
              risk_level     = GREATEST(scam_phones_summary.risk_level, 10),
              updated_at     = now()
          RETURNING
            phone,
            report_count,
            last_report_at,
            risk_level,
            post_ids,
            is_deleted,
            updated_at;
          `,
          [normalized]
        );

        const row = rows[0];

        // 3) เติม fields ที่ GraphQL schema/app ต้องการ แต่ DB ไม่มีจริง
        return {
          phone: row.phone,
          report_count: Number(row.report_count || 0),
          last_report_at: row.last_report_at ? new Date(row.last_report_at).toISOString() : null,
          risk_level: Number(row.risk_level || 0),
          updated_at: row.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString(),
          is_deleted: !!row.is_deleted,
          post_ids: Array.isArray(row.post_ids) ? row.post_ids : [],
          tags: [],   // ✅ DB ไม่มี tags
          ctx: null,  // ✅ DB ไม่มี ctx
        };
      });

      return result;
    },

    unblockScamPhone: async (_: any, { input }: any, ctx: any) => {
      const { phone, client_id, device_model, os_version, app_version } = input;

      const auth = requireAuth(ctx);
      if (!auth.isAuthenticated || !auth.author_id)
        throw new Error("Unauthenticated");

      const author_id = String(auth.author_id);

      const normalized = normalizeTel(phone);
      if (!normalized) throw new Error("Invalid phone");

      const { result } = await runInTransaction(author_id, async (client: any) => {

        // ✅ (1) log unblock event (ถ้ามี table นี้)
        await client.query(
          `
          INSERT INTO scam_phone_unblocks
            (user_id, phone, client_id, device_model, os_version, app_version)
          VALUES
            ($1::uuid, $2, $3::uuid, $4, $5, $6)
          `,
          [
            author_id,
            normalized,
            client_id,
            device_model ?? null,
            os_version ?? null,
            app_version ?? null,
          ]
        );

        // ✅ (2) update summary
        // ❌ เอา ctx ออก
        const { rows } = await client.query(
          `
          INSERT INTO scam_phones_summary
            (phone, report_count, last_report_at, risk_level, updated_at)
          VALUES
            ($1, 0, NULL, 0, now())
          ON CONFLICT (phone)
          DO UPDATE SET
              risk_level = GREATEST(COALESCE(scam_phones_summary.risk_level, 0) - 10, 0),
              updated_at = now()
          RETURNING
            phone,
            report_count,
            last_report_at,
            risk_level,
            updated_at,
            COALESCE(is_deleted, false) AS is_deleted,
            COALESCE(post_ids, ARRAY[]::uuid[]) AS post_ids;
          `,
          [normalized]
        );

        const row = rows?.[0] || {};

        return {
          phone: String(row.phone || normalized),
          report_count: Number(row.report_count || 0),
          last_report_at: toIsoOrNull(row.last_report_at),
          risk_level: Number(row.risk_level || 0),
          updated_at:
            toIsoOrNull(row.updated_at) || new Date().toISOString(),

          // เติม default field ให้ GraphQL
          tags: [],                 // ถ้าไม่มีใน DB
          is_deleted: !!row.is_deleted,
          post_ids: uuidArrayToStringArray(row.post_ids),
          ctx: null,                // 🔥 ใส่ null แทน (ไม่ต้อง SELECT จาก DB)
        };
      });

      return result;
    },
    createSupportTicket: async (_: any, { input }: any, ctx: any) => {
      // Public contact form: no login, but every call writes a ticket and sends an email from the
      // platform's domain, so bound it per sender address and per IP before doing either.
      await enforceAuthRateLimit(ctx, "support-ticket", String(input?.email || "").trim().toLowerCase(), 5, 20, 60 * 60_000);
      const ticketId = `SUP-${Date.now()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
      const ip =
        ctx?.req?.headers?.get?.("x-forwarded-for")?.split(",")[0]?.trim() ||
        ctx?.req?.headers?.get?.("x-real-ip") ||
        ctx?.req?.headers?.get?.("cf-connecting-ip") ||
        null;

      await query(
        `INSERT INTO support_tickets
           (ticket_id, name, email, phone, topic, subject, message, ref, page_url, user_agent, ip)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [
          ticketId,
          String(input.name || "").trim() || null,
          String(input.email || "").trim(),
          input.phone ? String(input.phone).trim() : null,
          String(input.topic || "").trim(),
          String(input.subject || "").trim(),
          String(input.message || "").trim(),
          input.ref ? String(input.ref).trim() : null,
          input.pageUrl ? String(input.pageUrl).slice(0, 1000) : null,
          input.userAgent ? String(input.userAgent).slice(0, 1000) : null,
          ip,
        ]
      );

      const subject = `[${ticketId}] ${input.topic.toUpperCase()}: ${input.subject}`;

      const html = `
        <h2>New Support Ticket</h2>
        <p><b>Ticket:</b> ${ticketId}</p>
        <p><b>Name:</b> ${escapeHtml(String(input.name || "-"))}</p>
        <p><b>Email:</b> ${escapeHtml(String(input.email || "-"))}</p>
        <p><b>Phone:</b> ${escapeHtml(String(input.phone ?? "-"))}</p>
        <p><b>Topic:</b> ${escapeHtml(String(input.topic || "-"))}</p>
        <p><b>Ref:</b> ${escapeHtml(String(input.ref ?? "-"))}</p>
        <p><b>Page:</b> ${escapeHtml(String(input.pageUrl ?? "-"))}</p>
        <p><b>User-Agent:</b> ${escapeHtml(String(input.userAgent ?? "-"))}</p>
        <hr />
        <pre style="white-space:pre-wrap">${escapeHtml(String(input.message || ""))}</pre>
      `;

      const to = supportEmail();
      if (!to) {
        // The ticket is stored and waits in the platform's ticket list; only the email is missing.
        await addLog("warn", "support", "Support ticket stored without an email: NEXT_PUBLIC_SUPPORT_TO_EMAIL is not set", {
          action: "support.email_not_configured", ticketId,
        });
        return { ok: true, message: "Received. We will reply soon.", ticketId };
      }
      try {
        await sendEmail(
          {
            to,
            subject,
            html,
            text: `${input.message}\n\nFrom: ${input.name} <${input.email}>`,
          },
          { category: "support", triggeredBy: "resolvers:createSupportTicket" }
        );
      } catch (e: any) {
        console.error("[support] email notification failed", sanitizeLogValue(e));
      }

      return { ok: true, message: "Received. We will reply soon.", ticketId };
    },
    bmsUpdateSupportTicket: async (_: any, { input }: any, ctx: any) => {
      await requirePlatformOnly(ctx);
      const ticketId = String(input.id || "").trim();
      const nextStatus = input.status ? String(input.status).trim() : null;
      const comment = input.comment ? String(input.comment).trim() : "";
      const allowedStatuses = new Set(["open", "pending", "closed"]);
      const actorId = ctx?.admin?.id ? String(ctx.admin.id) : null;
      const actorEmail = ctx?.admin?.email ? String(ctx.admin.email) : null;

      if (!ticketId) {
        throw new GraphQLError("ticket id is required", { extensions: { code: "BAD_USER_INPUT" } });
      }
      if (nextStatus && !allowedStatuses.has(nextStatus)) {
        throw new GraphQLError("invalid support ticket status", { extensions: { code: "BAD_USER_INPUT" } });
      }
      if (!nextStatus && !comment) {
        throw new GraphQLError("status or comment is required", { extensions: { code: "BAD_USER_INPUT" } });
      }

      const { result } = await runInTransaction(actorId || "00000000-0000-0000-0000-000000000000", async (client) => {
        const current = await client.query<any>(
          `SELECT id, ticket_id, name, email, phone, topic, subject, message, ref, page_url,
                  user_agent, ip, status, created_at, updated_at, closed_at, diagnostic_bundle_id
             FROM support_tickets
            WHERE id = $1
            FOR UPDATE`,
          [ticketId]
        );
        const row = current.rows[0];
        if (!row) {
          throw new GraphQLError("support ticket not found", { extensions: { code: "NOT_FOUND" } });
        }

        const fromStatus = row.status;
        const toStatus = nextStatus || fromStatus;

        if (nextStatus && nextStatus !== fromStatus) {
          const closedAtSql = nextStatus === "closed"
            ? "now()"
            : fromStatus === "closed"
            ? "NULL"
            : "closed_at";
          await client.query(
            `UPDATE support_tickets
                SET status = $2,
                    updated_at = now(),
                    closed_at = ${closedAtSql}
              WHERE id = $1`,
            [ticketId, nextStatus]
          );
        } else if (comment) {
          await client.query(`UPDATE support_tickets SET updated_at = now() WHERE id = $1`, [ticketId]);
        }

        if (comment || nextStatus) {
          const body = comment || `Status changed: ${fromStatus} -> ${toStatus}`;
          await client.query(
            `INSERT INTO support_ticket_comments
               (ticket_id, author_id, author_email, from_status, to_status, body)
             VALUES ($1,$2,$3,$4,$5,$6)`,
            [ticketId, actorId, actorEmail, fromStatus, toStatus, body]
          );
        }

        const updated = await client.query<any>(
          `SELECT id, ticket_id, name, email, phone, topic, subject, message, ref, page_url,
                  user_agent, ip, status, created_at, updated_at, closed_at, diagnostic_bundle_id
             FROM support_tickets
            WHERE id = $1`,
          [ticketId]
        );
        const comments = await client.query<any>(
          `SELECT id, ticket_id, author_id, author_email, from_status, to_status, body, created_at
             FROM support_ticket_comments
            WHERE ticket_id = $1
            ORDER BY created_at DESC`,
          [ticketId]
        );
        return mapSupportTicket(updated.rows[0], comments.rows);
      });

      return result;
    },

    uploadDiagnostics: async (_: any, { input }: any, ctx: any) => {
      const auth = requireAuth(ctx, { optionalWeb: true, optionalAndroid: true });
      const actorId = auth?.author_id ? String(auth.author_id) : null;

      const payload = input || {};
      const exportedAt = String(payload.exportedAt || "").trim();
      const platform = String(payload.platform || "").trim();
      const diagnosticsJson = String(payload.diagnosticsJson || "").trim();

      if (!platform) {
        throw new GraphQLError("platform is required", {
          extensions: { code: "BAD_USER_INPUT" },
        });
      }

      if (!exportedAt) {
        throw new GraphQLError("exportedAt is required", {
          extensions: { code: "BAD_USER_INPUT" },
        });
      }

      if (!diagnosticsJson) {
        throw new GraphQLError("diagnosticsJson is required", {
          extensions: { code: "BAD_USER_INPUT" },
        });
      }

      const uploadId = randomUUID();
      const diagnosticsLength = diagnosticsJson.length;
      const callLogsLength = String(payload.callCheckLogsJson || "").length;

      // Minimal payload safety to avoid oversized log rows or accidental crashes.
      const safeMeta = {
        uploadId,
        userId: payload.userId ? String(payload.userId) : actorId,
        actorId,
        platform,
        appVersion: String(payload.appVersion || ""),
        buildNumber: String(payload.buildNumber || ""),
        packageName: String(payload.packageName || ""),
        deviceModel: String(payload.deviceModel || ""),
        osVersion: String(payload.osVersion || ""),
        exportedAt,
        diagnosticsSize: diagnosticsLength,
        callCheckLogsSize: callLogsLength,
      };

      try {
        // Debug helpers for on-device issue tracing without exposing auth secrets.
        console.info("[uploadDiagnostics] mutation reached", {
          uploadId,
          inputKeys: Object.keys(payload || {}),
          platform,
          packageName: safeMeta.packageName,
        });

        await addLog("info", "diagnostics-upload", "Mobile diagnostics uploaded", {
          ...safeMeta,
          diagnosticsPreview: diagnosticsJson.slice(0, 4000),
          callCheckLogsPreview: String(payload.callCheckLogsJson || "").slice(0, 4000),
        });

        return {
          success: true,
          message: "Diagnostics uploaded",
          uploadId,
        };
      } catch (err: any) {
        console.error("[uploadDiagnostics] failed", {
          uploadId,
          message: sanitizeLogText(err?.message || "unknown"),
        });

        await addLog("error", "diagnostics-upload", "Mobile diagnostics upload failed", {
          ...safeMeta,
          error: err?.message || "unknown",
        });

        return {
          success: false,
          message: "Failed to store diagnostics",
          uploadId,
        };
      }
    },

    reportBankAccount: async (_: any, { input }: any, ctx: any) => {
      const {
        bank_name,
        account_no,
        note,
        client_id,
        device_model,
        os_version,
        app_version,
      } = input;

      // const { author_id } = requireAuth(ctx, { optionalWeb: true, optionalAndroid: true });

      const auth =  requireAuth(ctx, { optionalWeb: true, optionalAndroid: true });
      if (!auth.isAuthenticated || !auth.author_id) {
        throw new Error("Unauthenticated");
      }
      const author_id = String(auth.author_id);

      const bankName = String(bank_name || "").trim();
      const accRaw = String(account_no || "").trim();
      const accNorm = normalizeAccountNo(accRaw);

      if (!bankName || !accNorm) {
        throw new GraphQLError("bank_name and account_no are required", {
          extensions: { code: "BAD_USER_INPUT" },
        });
      }

      const { result } = await runInTransaction(author_id, async (client: any) => {
        const clientIdSafe = String(client_id || "");
        if (!clientIdSafe) {
          throw new GraphQLError("Missing client_id", { extensions: { code: "BAD_USER_INPUT" } });
        }

        // Detect legacy UNIQUE(client_id) index. We must not enforce single-target per client
        // when the index is already dropped.
        const { rows: legacyIdxRows } = await client.query(
          `
          SELECT 1
          FROM pg_indexes
          WHERE schemaname = 'public'
            AND indexname = 'scam_bank_account_reports_client_id_ux'
          LIMIT 1
          `
        );
        const hasLegacyClientIdUnique = legacyIdxRows.length > 0;

        // If legacy index exists, prevent a hard INSERT failure that would abort the tx.
        if (hasLegacyClientIdUnique) {
          const { rows: existingRows } = await client.query(
            `
            SELECT bank_name, account_norm
            FROM scam_bank_account_reports
            WHERE client_id = $1
            LIMIT 1
            `,
            [clientIdSafe]
          );

          const existing = existingRows?.[0];
          if (existing) {
            const sameTarget =
              String(existing.bank_name || "").trim() === bankName &&
              String(existing.account_norm || "").trim() === accNorm;

            if (!sameTarget) {
              throw new GraphQLError(
                "This DB still has legacy UNIQUE(client_id) on scam_bank_account_reports, so one device cannot report multiple bank accounts. Apply the migration to drop scam_bank_account_reports_client_id_ux.",
                { extensions: { code: "FAILED_PRECONDITION" } }
              );
            }

            // Idempotent: already reported same bank/account from this client_id.
            // Continue to read summary without issuing an INSERT.
          } else {
            try {
              await client.query(
                `
                INSERT INTO scam_bank_account_reports
                  (bank_name, account_no, account_norm, note, client_id, device_model, os_version, app_version)
                VALUES
                  ($1,$2,$3,$4,$5,$6,$7,$8)
                ON CONFLICT (client_id, bank_name, account_norm)
                DO UPDATE SET
                  account_no   = EXCLUDED.account_no,
                  note         = EXCLUDED.note,
                  device_model = EXCLUDED.device_model,
                  os_version   = EXCLUDED.os_version,
                  app_version  = EXCLUDED.app_version
                `,
                [
                  bankName,
                  accRaw,
                  accNorm,
                  note || null,
                  clientIdSafe,
                  device_model || null,
                  os_version || null,
                  app_version || null,
                ]
              );
            } catch (e: any) {
              const msg = String(e?.message || "");
              const isDup =
                msg.includes("scam_bank_account_reports_client_id_ux") ||
                msg.includes("duplicate key value violates unique constraint \"scam_bank_account_reports_client_id_ux\"");
              if (isDup) {
                throw new GraphQLError(
                  "This DB still has legacy UNIQUE(client_id) on scam_bank_account_reports. Apply the migration to drop scam_bank_account_reports_client_id_ux.",
                  { extensions: { code: "FAILED_PRECONDITION" } }
                );
              }
              throw e;
            }
          }
        } else {
          // Normal path (after migration): allow many rows per client_id, idempotent per (client_id, bank_name, account_norm)
          await client.query(
            `
            INSERT INTO scam_bank_account_reports
              (bank_name, account_no, account_norm, note, client_id, device_model, os_version, app_version)
            VALUES
              ($1,$2,$3,$4,$5,$6,$7,$8)
            ON CONFLICT (client_id, bank_name, account_norm)
            DO UPDATE SET
              account_no   = EXCLUDED.account_no,
              note         = EXCLUDED.note,
              device_model = EXCLUDED.device_model,
              os_version   = EXCLUDED.os_version,
              app_version  = EXCLUDED.app_version
            `,
            [
              bankName,
              accRaw,
              accNorm,
              note || null,
              clientIdSafe,
              device_model || null,
              os_version || null,
              app_version || null,
            ]
          );
        }

        // 2) trigger จะ upsert summary แล้ว -> read summary กลับ
        const { rows } = await client.query(
          `
          SELECT
            bank_name,
            account_no,
            account_norm,
            report_count,
            last_report_at,
            risk_level,
            updated_at
          FROM scam_bank_accounts_summary
          WHERE bank_name = $1 AND account_norm = $2
          LIMIT 1
          `,
          [bankName, accNorm]
        );

        const s = rows[0];
        if (!s) {
          // safety fallback (ไม่น่าเกิด)
          return {
            bank_name: bankName,
            account_no_masked: maskAccount(accNorm),
            account_norm: accNorm,
            report_count: 1,
            last_report_at: new Date().toISOString(),
            risk_level: 10,
            updated_at: new Date().toISOString(),
          };
        }

        return {
          bank_name: s.bank_name,
          account_no_masked: maskAccount(s.account_no || s.account_norm),
          account_norm: s.account_norm,
          report_count: Number(s.report_count || 0),
          last_report_at: s.last_report_at ? new Date(s.last_report_at).toISOString() : null,
          risk_level: Number(s.risk_level || calcRisk(Number(s.report_count || 0))),
          updated_at: s.updated_at ? new Date(s.updated_at).toISOString() : new Date().toISOString(),
        };
      });

      return result;
    },

    reportScamBankAccount: async (_: any, { input }: any, ctx: any) => {
      const {
        bank_name,
        account,
        note,
        client_id,
        device_model,
        os_version,
        app_version,
      } = input;

      const auth = requireAuth(ctx);

      if (!auth.isAuthenticated || !auth.author_id) {
        throw new Error("Unauthenticated");
      }

      const authorIdSafe = String(auth.author_id);
      const bankNameSafe = String(bank_name || "").trim() || "UNKNOWN";
      const accountNoSafe = String(account || "").trim();
      const accountNormSafe = normalizeBankAccount(account);
      const noteSafe = note?.trim() ? note.trim() : null;
      const clientIdSafe = String(client_id || "");

      if (!accountNormSafe) {
        throw new Error("Invalid account");
      }

      const { result } = await runInTransaction(authorIdSafe, async (client: any) => {
        if (!clientIdSafe) {
          throw new GraphQLError("Missing client_id", { extensions: { code: "BAD_USER_INPUT" } });
        }

        // Multi-device source-of-truth: treat "my blocked bank" as user-scoped.
        // If this user already reported this bank+account, skip INSERT to avoid duplicates across devices.
        const { rows: myExistingRows } = await client.query(
          `
          SELECT 1
          FROM scam_bank_account_reports
          WHERE user_id = $1::uuid AND bank_name = $2 AND account_norm = $3
          LIMIT 1
          `,
          [authorIdSafe, bankNameSafe, accountNormSafe]
        );

        const alreadyReportedByMe = myExistingRows.length > 0;

        // Detect legacy UNIQUE(client_id) index so we don't accidentally block multi-report after migration.
        const { rows: legacyIdxRows } = await client.query(
          `
          SELECT 1
          FROM pg_indexes
          WHERE schemaname = 'public'
            AND indexname = 'scam_bank_account_reports_client_id_ux'
          LIMIT 1
          `
        );
        const hasLegacyClientIdUnique = legacyIdxRows.length > 0;

        if (alreadyReportedByMe) {
          // Keep latest metadata (note/device/app) for observability, but don't create a new report row.
          await client.query(
            `
            UPDATE scam_bank_account_reports
            SET
              account_no   = $4,
              note         = $5,
              client_id    = $6,
              device_model = $7,
              os_version   = $8,
              app_version  = $9
            WHERE user_id = $1::uuid AND bank_name = $2 AND account_norm = $3
            `,
            [
              authorIdSafe,
              bankNameSafe,
              accountNormSafe,
              accountNoSafe,
              noteSafe,
              clientIdSafe,
              device_model ?? null,
              os_version ?? null,
              app_version ?? null,
            ]
          );
        } else if (hasLegacyClientIdUnique) {
          const { rows: existingRows } = await client.query(
            `
            SELECT bank_name, account_norm
            FROM scam_bank_account_reports
            WHERE client_id = $1
            LIMIT 1
            `,
            [clientIdSafe]
          );
          const existing = existingRows?.[0];
          if (existing) {
            const sameTarget =
              String(existing.bank_name || "").trim() === bankNameSafe &&
              String(existing.account_norm || "").trim() === accountNormSafe;
            if (!sameTarget) {
              throw new GraphQLError(
                "This DB still has legacy UNIQUE(client_id) on scam_bank_account_reports, so one device cannot report multiple bank accounts. Apply the migration to drop scam_bank_account_reports_client_id_ux.",
                { extensions: { code: "FAILED_PRECONDITION" } }
              );
            }
            // Idempotent: same target already exists; skip INSERT.
          } else {
            try {
              await client.query(
                `
                INSERT INTO scam_bank_account_reports
                  (
                    user_id,
                    bank_name,
                    account_no,
                    account_norm,
                    note,
                    client_id,
                    device_model,
                    os_version,
                    app_version,
                    created_at
                  )
                VALUES
                  (
                    $1::uuid,
                    $2,
                    $3,
                    $4,
                    $5,
                    $6,
                    $7,
                    $8,
                    $9,
                    now()
                  )
                ON CONFLICT (client_id, bank_name, account_norm)
                DO UPDATE SET
                  user_id      = EXCLUDED.user_id,
                  account_no   = EXCLUDED.account_no,
                  note         = EXCLUDED.note,
                  device_model = EXCLUDED.device_model,
                  os_version   = EXCLUDED.os_version,
                  app_version  = EXCLUDED.app_version
                `,
                [
                  authorIdSafe,
                  bankNameSafe,
                  accountNoSafe,
                  accountNormSafe,
                  noteSafe,
                  clientIdSafe,
                  device_model ?? null,
                  os_version ?? null,
                  app_version ?? null,
                ]
              );
            } catch (e: any) {
              const msg = String(e?.message || "");
              const isDup =
                msg.includes("scam_bank_account_reports_client_id_ux") ||
                msg.includes("duplicate key value violates unique constraint \"scam_bank_account_reports_client_id_ux\"");
              if (isDup) {
                // Do not attempt any follow-up queries in this transaction; it's aborted.
                throw new GraphQLError(
                  "This DB still has legacy UNIQUE(client_id) on scam_bank_account_reports. Apply the migration to drop scam_bank_account_reports_client_id_ux.",
                  { extensions: { code: "FAILED_PRECONDITION" } }
                );
              }
              throw e;
            }
          }
        } else {
          // After migration: allow many reports per client_id; idempotent per composite key.
          await client.query(
            `
            INSERT INTO scam_bank_account_reports
              (
                user_id,
                bank_name,
                account_no,
                account_norm,
                note,
                client_id,
                device_model,
                os_version,
                app_version,
                created_at
              )
            VALUES
              (
                $1::uuid,
                $2,
                $3,
                $4,
                $5,
                $6,
                $7,
                $8,
                $9,
                now()
              )
            ON CONFLICT (client_id, bank_name, account_norm)
            DO UPDATE SET
              user_id      = EXCLUDED.user_id,
              account_no   = EXCLUDED.account_no,
              note         = EXCLUDED.note,
              device_model = EXCLUDED.device_model,
              os_version   = EXCLUDED.os_version,
              app_version  = EXCLUDED.app_version
            `,
            [
              authorIdSafe,
              bankNameSafe,
              accountNoSafe,
              accountNormSafe,
              noteSafe,
              clientIdSafe,
              device_model ?? null,
              os_version ?? null,
              app_version ?? null,
            ]
          );
        }

        // Read summary (maintained by trigger scam_bank_account_reports_agg_tg on INSERT)
        const { rows } = await client.query(
          `
          SELECT
            bank_name,
            account_no,
            account_norm,
            report_count,
            last_report_at,
            risk_level,
            updated_at
          FROM scam_bank_accounts_summary
          WHERE bank_name = $1 AND account_norm = $2
          LIMIT 1
          `,
          [bankNameSafe, accountNormSafe]
        );

        const s = rows[0];
        if (!s) {
          // Fallback (should be rare): compute from reports
          const { rows: aggRows } = await client.query(
            `
            SELECT COUNT(*)::int AS cnt, MAX(created_at) AS last_at
            FROM scam_bank_account_reports
            WHERE bank_name = $1 AND account_norm = $2
            `,
            [bankNameSafe, accountNormSafe]
          );
          const cnt = Number(aggRows?.[0]?.cnt || 0);
          const lastAt = aggRows?.[0]?.last_at || null;
          return shapeScamBankAccount({
            bank_name: bankNameSafe,
            account_no: accountNoSafe,
            account_norm: accountNormSafe,
            report_count: cnt,
            last_report_at: lastAt,
            risk_level: cnt > 0 ? 10 : 0,
            updated_at: new Date().toISOString(),
          });
        }

        return shapeScamBankAccount(s);
      });

      // Publish AFTER commit only
      try {
        const payload: MyBankBlockStatusChangedPayload = {
          user_id: authorIdSafe,
          action: "BLOCK",
          bank_name: bankNameSafe,
          account_norm: accountNormSafe,
          blocked: true,
          updated_at: new Date().toISOString(),
        };
        await publishRealtimeHint(topicMyBankBlockStatusChanged(authorIdSafe), {
          myBankBlockStatusChanged: payload,
        });
      } catch (e) {
        console.warn("[reportScamBankAccount] publish myBankBlockStatusChanged failed", sanitizeLogValue(e));
      }

      return result;
    },

    unreportScamBankAccount: async (_: any, { input }: any, ctx: any) => {
      const { bank_name, account } = input;

      const auth = requireAuth(ctx);
      if (!auth.isAuthenticated || !auth.author_id) throw new Error("Unauthenticated");

      const bankNameSafe = String(bank_name || "").trim() || "UNKNOWN";
      const accNorm = normalizeBankAccount(account);
      if (!accNorm) throw new Error("Invalid account");

      const authorIdSafe = String(auth.author_id);

      const { result } = await runInTransaction(authorIdSafe, async (client: any) => {
        // 1) Multi-device: unreport is USER-scoped (remove my report regardless of device)
        await client.query(
          `
          DELETE FROM scam_bank_account_reports
          WHERE user_id = $1::uuid
            AND bank_name = $2
            AND account_norm = $3
          `,
          [authorIdSafe, bankNameSafe, accNorm]
        );

        // 2) rebuild summary จาก reports ที่เหลือ
        const { rows: aggRows } = await client.query(
          `
          SELECT
            COUNT(*)::int AS cnt,
            MAX(created_at) AS last_at
          FROM scam_bank_account_reports
          WHERE bank_name = $1 AND account_norm = $2
          `,
          [bankNameSafe, accNorm]
        );

        const cnt = Number(aggRows?.[0]?.cnt || 0);
        const lastAt = aggRows?.[0]?.last_at || null;

        if (cnt <= 0) {
          // ไม่มีรายงานเหลือ → ลบ summary ทิ้งเลย
          await client.query(
            `DELETE FROM scam_bank_accounts_summary WHERE bank_name = $1 AND account_norm = $2`,
            [bankNameSafe, accNorm]
          );

          return shapeScamBankAccount({
            bank_name: bankNameSafe,
            account_no: String(account || "").trim(),
            account_norm: accNorm,
            report_count: 0,
            last_report_at: null,
            risk_level: 0,
            updated_at: new Date().toISOString(),
          });
        }

        const nextRisk = Math.min(cnt * 10, 100);

        const { rows: upRows } = await client.query(
          `
          UPDATE scam_bank_accounts_summary
          SET
            report_count   = $3,
            last_report_at = $4,
            risk_level     = $5,
            updated_at     = now()
          WHERE bank_name = $1 AND account_norm = $2
          RETURNING
            bank_name, account_no, account_norm, report_count, last_report_at, risk_level, updated_at
          `,
          [bankNameSafe, accNorm, cnt, lastAt, nextRisk]
        );

        // ถ้าดันไม่มีแถว (edge) → insert ใหม่
        const row = upRows?.[0];
        if (row) return shapeScamBankAccount(row);

        const { rows: insRows } = await client.query(
          `
          INSERT INTO scam_bank_accounts_summary
            (bank_name, account_no, account_norm, report_count, last_report_at, risk_level, updated_at)
          VALUES
            ($1, $2, $3, $4, $5, $6, now())
          RETURNING
            bank_name, account_no, account_norm, report_count, last_report_at, risk_level, updated_at
          `,
          [bankNameSafe, String(account || "").trim(), accNorm, cnt, lastAt, nextRisk]
        );

        return shapeScamBankAccount(insRows[0]);
      });

      // Publish AFTER commit only
      try {
        const payload: MyBankBlockStatusChangedPayload = {
          user_id: authorIdSafe,
          action: "UNBLOCK",
          bank_name: bankNameSafe,
          account_norm: accNorm,
          blocked: false,
          updated_at: new Date().toISOString(),
        };
        await publishRealtimeHint(topicMyBankBlockStatusChanged(authorIdSafe), {
          myBankBlockStatusChanged: payload,
        });
      } catch (e) {
        console.warn("[unreportScamBankAccount] publish myBankBlockStatusChanged failed", sanitizeLogValue(e));
      }

      return result;
    },

    // ================================
    // Role Management Mutations
    // ================================
    createRole: async (_: any, { input }: { input: any }, ctx: any) => {
      await requirePlatformOnly(ctx); // role = นิยามกลางทั้งระบบ → platform admin เท่านั้น
      const { author_id } = requireAuth(ctx);

      const { name, description, is_active } = input;

      // Validate name
      const trimmedName = String(name || '').trim();
      if (!trimmedName) {
        throw new Error('Role name is required and cannot be empty');
      }

      if (trimmedName.length < 2 || trimmedName.length > 50) {
        throw new Error('Role name must be between 2 and 50 characters');
      }

      try {
        // Check for duplicate name
        const { rows: existing } = await query(
          `SELECT id FROM roles WHERE LOWER(name) = LOWER($1) LIMIT 1`,
          [trimmedName]
        );

        if (existing.length > 0) {
          throw new Error(`Role with name "${trimmedName}" already exists`);
        }

        // Insert new role
        const { rows } = await query(
          `INSERT INTO roles (name, description, is_active, created_at, updated_at)
           VALUES ($1, $2, $3, now(), now())
           RETURNING id, name, description, is_active, created_at, updated_at`,
          [trimmedName, description || null, is_active !== false]
        );
        await audit(ctx, "role.create", rows[0]?.id ?? null, { name: trimmedName, isActive: is_active !== false });

        return rows[0];
      } catch (err: any) {
        console.error('[Mutation] createRole error:', sanitizeLogValue(err));
        throw new Error(err.message || 'Failed to create role');
      }
    },

    updateRole: async (_: any, { id, input }: { id: string; input: any }, ctx: any) => {
      await requirePlatformOnly(ctx); // role = นิยามกลางทั้งระบบ → platform admin เท่านั้น
      const { author_id } = requireAuth(ctx);

      const { name, description, is_active } = input;

      try {
        // Check if role exists
        const { rows: existingRole } = await query(
          `SELECT id, name FROM roles WHERE id = $1 LIMIT 1`,
          [id]
        );

        if (existingRole.length === 0) {
          throw new Error('Role not found');
        }

        // Build dynamic update
        const updates: string[] = [];
        const params: any[] = [];
        let paramIndex = 1;

        if (name !== undefined) {
          const trimmedName = String(name || '').trim();
          if (!trimmedName) {
            throw new Error('Role name cannot be empty');
          }

          if (trimmedName.length < 2 || trimmedName.length > 50) {
            throw new Error('Role name must be between 2 and 50 characters');
          }

          // Check for duplicate name (excluding current role)
          const { rows: duplicate } = await query(
            `SELECT id FROM roles WHERE LOWER(name) = LOWER($1) AND id != $2 LIMIT 1`,
            [trimmedName, id]
          );

          if (duplicate.length > 0) {
            throw new Error(`Role with name "${trimmedName}" already exists`);
          }

          updates.push(`name = $${paramIndex++}`);
          params.push(trimmedName);
        }

        if (description !== undefined) {
          updates.push(`description = $${paramIndex++}`);
          params.push(description || null);
        }

        if (is_active !== undefined) {
          updates.push(`is_active = $${paramIndex++}`);
          params.push(!!is_active);
        }

        if (updates.length === 0) {
          // No updates, return current role
          const { rows } = await query(
            `SELECT id, name, description, is_active, created_at, updated_at FROM roles WHERE id = $1`,
            [id]
          );
          return rows[0];
        }

        // Add updated_at
        updates.push(`updated_at = now()`);

        // Add id parameter
        params.push(id);

        const { rows } = await query(
          `UPDATE roles 
           SET ${updates.join(', ')}
           WHERE id = $${paramIndex}
           RETURNING id, name, description, is_active, created_at, updated_at`,
          params
        );
        // Same evidence as setRoleActive: this path can also switch a global role on or off.
        await audit(ctx, "role.update", id, {
          previousName: existingRole[0]?.name ?? null,
          name: rows[0]?.name ?? null,
          ...(is_active !== undefined ? { isActive: !!is_active } : {}),
          changed: updates.filter((u) => !u.startsWith("updated_at")).map((u) => u.split(" ")[0]),
        });

        return rows[0];
      } catch (err: any) {
        console.error('[Mutation] updateRole error:', sanitizeLogValue(err));
        throw new Error(err.message || 'Failed to update role');
      }
    },

    deleteRole: async (_: any, { id }: { id: string }, ctx: any) => {
      await requirePlatformOnly(ctx); // role = นิยามกลางทั้งระบบ → platform admin เท่านั้น
      const { author_id } = requireAuth(ctx);
      console.log('[Mutation] deleteRole:', author_id, id);

      try {
        // Check if role exists
        const { rows: existingRole } = await query(
          `SELECT id, name FROM roles WHERE id = $1 LIMIT 1`,
          [id]
        );

        if (existingRole.length === 0) {
          throw new Error('Role not found');
        }

        // Check if any users are using this role
        const { rows: usersWithRole } = await query(
          `SELECT COUNT(*)::int AS count FROM users WHERE role_id = $1`,
          [id]
        );

        const userCount = usersWithRole[0]?.count || 0;

        if (userCount > 0) {
          throw new Error(
            `Cannot delete role "${existingRole[0].name}" because ${userCount} user(s) are assigned to it. ` +
            `Please reassign these users to another role or deactivate the role instead.`
          );
        }

        // Safe to delete (no users are using this role)
        await query(`DELETE FROM roles WHERE id = $1`, [id]);
        await audit(ctx, "role.delete", id, { name: existingRole[0]?.name ?? null });

        console.log('[Mutation] deleteRole success:', id);
        return true;
      } catch (err: any) {
        console.error('[Mutation] deleteRole error:', sanitizeLogValue(err));
        throw new Error(err.message || 'Failed to delete role');
      }
    },

    setRoleActive: async (_: any, { id, is_active }: { id: string; is_active: boolean }, ctx: any) => {
      // Same rule as create/update/delete: a role is a global definition shared by every shop.
      await requirePlatformOnly(ctx);
      const { author_id } = requireAuth(ctx);
      console.log('[Mutation] setRoleActive:', author_id, id, is_active);

      try {
        // Check if role exists
        const { rows: existingRole } = await query(
          `SELECT id FROM roles WHERE id = $1 LIMIT 1`,
          [id]
        );

        if (existingRole.length === 0) {
          throw new Error('Role not found');
        }

        // Update is_active status
        const { rows } = await query(
          `UPDATE roles 
           SET is_active = $1, updated_at = now()
           WHERE id = $2
           RETURNING id, name, description, is_active, created_at, updated_at`,
          [!!is_active, id]
        );
        await audit(ctx, "role.set_active", id, { name: rows[0]?.name ?? null, isActive: !!is_active });

        console.log('[Mutation] setRoleActive success:', rows[0]);
        return rows[0];
      } catch (err: any) {
        console.error('[Mutation] setRoleActive error:', sanitizeLogValue(err));
        throw new Error(err.message || 'Failed to set role active status');
      }
    },

    ...phoneResolvers.Mutation,
    ...contactSpamResolvers.Mutation,
    ...bmsOrdersResolvers.Mutation,
    ...bmsProductsResolvers.Mutation,
    ...bmsCustomersResolvers.Mutation,
    ...bmsDashboardResolvers.Mutation,
    ...bmsAiQualityResolvers.Mutation,
    ...bmsChannelsResolvers.Mutation,
    ...bmsAiConfigResolvers.Mutation,
    ...bmsSqlConsoleResolvers.Mutation,
    ...bmsSaasResolvers.Mutation,
    ...bmsPurchaseResolvers.Mutation,
    ...bmsBranchRequisitionsResolvers.Mutation,
    ...bmsPaymentsResolvers.Mutation,
    ...bmsShippingResolvers.Mutation,
    ...bmsInboxResolvers.Mutation,
    ...bmsAssistantResolvers.Mutation,
    ...bmsStoreProfileResolvers.Mutation,
    ...bmsStockCapabilityResolvers.Mutation,
    ...bmsCouponsResolvers.Mutation,
    ...bmsProductPriceTiersResolvers.Mutation,
    ...bmsProductPromotionsResolvers.Mutation,
    ...bmsMembershipResolvers.Mutation,
    ...bmsPosResolvers.Mutation,
    ...bmsPosDeviceResolvers.Mutation,
    ...bmsMobileOperationsResolvers.Mutation,
    ...bmsRestaurantFloorAdminResolvers.Mutation,
    ...bmsArResolvers.Mutation,
    ...bmsReportEngineResolvers.Mutation,
    ...bmsReportScheduleResolvers.Mutation,
    ...bmsBoardGameAnalyticsResolvers.Mutation,
    ...bmsFollowupsResolvers.Mutation,
    ...bmsRetentionCampaignResolvers.Mutation,
    ...bmsPharmacyResolvers.Mutation,
    ...bmsRestockSubscriptionsResolvers.Mutation,
    ...bmsMasterDataResolvers.Mutation,
  },
  BmsOrder: bmsOrdersResolvers.BmsOrder,
  BmsOrderItem: bmsOrdersResolvers.BmsOrderItem,
  BmsProduct: bmsProductsResolvers.BmsProduct,
  BmsProductReadinessIssue: bmsProductsResolvers.BmsProductReadinessIssue,
  BmsRecipeCostEstimate: bmsStockCapabilityResolvers.BmsRecipeCostEstimate,
  BmsCustomer: bmsCustomersResolvers.BmsCustomer,
  BmsCustomerAddress: bmsCustomersResolvers.BmsCustomerAddress,
  BmsPurchaseOrder: bmsPurchaseResolvers.BmsPurchaseOrder,
  BmsPayment: bmsPaymentsResolvers.BmsPayment,
  BmsShipment: bmsShippingResolvers.BmsShipment,
  BmsConversation: bmsInboxResolvers.BmsConversation,
  BmsConversationNote: bmsInboxResolvers.BmsConversationNote,
  BmsAuditEntry: bmsDashboardResolvers.BmsAuditEntry,
  // Type resolvers below were exported but never listed here, so the live schema used default
  // property reads: couponSummary skipped its coupon.view mask, tracking events returned snake_case
  // rows into non-null camelCase fields, and parked carts skipped normalization.
  // graphql-type-resolver-wiring-contract keeps every exported type resolver attached.
  BmsDashboard: bmsDashboardResolvers.BmsDashboard,
  BmsOperationalAlerts: bmsDashboardResolvers.BmsOperationalAlerts,
  BmsShipmentTrackingEvent: bmsShippingResolvers.BmsShipmentTrackingEvent,
  BmsPosParkedSale: bmsPosDeviceResolvers.BmsPosParkedSale,
  BmsPosParkActionResult: bmsPosDeviceResolvers.BmsPosParkActionResult,
};

export const resolvers = {
  ...rawResolvers,
  Query: wrapResolverMap("Query", rawResolvers.Query as unknown as Record<string, unknown>),
  Mutation: wrapResolverMap("Mutation", rawResolvers.Mutation as unknown as Record<string, unknown>),
};
