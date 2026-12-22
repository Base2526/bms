// apps/web/lib/storage.ts
// -------------------------------------------------------------
// Public API for stored files. Physical placement is decided by the driver in
// lib/storageDrivers (`local` by default, `s3` for multi-instance deploys) —
// nothing outside this module should build a filesystem path from `relpath`.
//
// `relpath` in the `files` table is the driver-independent key and keeps the
// same YYYY/MM/DD/<timestamp>-<name> shape it always had, so switching drivers
// is a copy of the existing tree into a bucket, not a data migration.
// -------------------------------------------------------------
import crypto from "crypto";
import { Readable } from "stream";
import { query } from "@/lib/db";
import { getStorageDriver, toStorageKey } from "@/lib/storageDrivers";
import type { ByteRange, StoredStat } from "@/lib/storageDrivers";
import { STORAGE_DIR as LOCAL_STORAGE_DIR } from "@/lib/storageDrivers/local";

/**
 * @deprecated Only meaningful for the `local` driver. Use readStoredFile /
 * openStoredFileStream / statStoredFile instead of joining paths yourself.
 */
export const STORAGE_DIR = LOCAL_STORAGE_DIR;

export type StoredFileRow = {
  id: number;
  filename: string;
  original_name: string | null;
  mimetype: string | null;
  size: number;
  checksum: string;
  relpath: string;
  created_at: string;
  updated_at: string;
};

/** Bytes already written to the storage driver but not yet registered in `files`. */
export type PendingStoredFile = Omit<StoredFileRow, "id" | "created_at" | "updated_at">;

/** คีย์โฟลเดอร์ย่อยตามวันที่: YYYY/MM/DD */
export function dateKeyPrefix(): string {
  const now = new Date();
  return [
    String(now.getFullYear()),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("/");
}

/** ทำชื่อไฟล์ให้ปลอดภัย */
export function makeSafeName(name: string) {
  return name.normalize("NFKD").replace(/[^\w.\-]+/g, "_").slice(0, 180);
}

function buildKey(rawName: string): { key: string; storedName: string } {
  const safeName = makeSafeName(rawName || "file.bin");
  const extensionAt = safeName.lastIndexOf(".");
  const hasExtension = extensionAt > 0;
  const stem = hasExtension ? safeName.slice(0, extensionAt) : safeName;
  const extension = hasExtension ? safeName.slice(extensionAt) : "";
  // Keep the established `<timestamp>-<kind>-...` prefix used by the private-file
  // authorization classifiers, while making every physical object key collision-proof.
  const storedName = `${Date.now()}-${stem}-${crypto.randomUUID()}${extension}`;
  return { key: `${dateKeyPrefix()}/${storedName}`, storedName };
}

/**
 * public  = /api/files/[id] เสิร์ฟให้ทุกคนโดยไม่ต้องล็อกอิน (รูปสินค้าหน้าร้าน,
 *           ไฟล์ของฟีเจอร์ชุมชนเดิม)
 * private = route นั้นต้องมี session (สลิปโอนเงิน, ไฟล์แนบ Inbox, รายงาน)
 *
 * ค่าปริยายของคอลัมน์ในฐาน (9.26) คือ private — โค้ดใหม่ที่ลืมระบุจะได้ของที่
 * ปลอดภัยกว่า ไม่ใช่หลุดออกไป
 */
export type FileVisibility = "public" | "private";

async function insertFileRow(params: {
  storedName: string;
  originalName: string | null;
  mimetype: string | null;
  size: number;
  checksum: string;
  key: string;
  visibility: FileVisibility;
  /** ร้านเจ้าของไฟล์ (9.27) — null = ไม่ผูกร้าน (ไฟล์ของฟีเจอร์ชุมชนเดิม) */
  tenantId?: string | null;
  /** ผู้ใช้อัปโหลด/เจ้าของ (10.109) — derive จาก session เท่านั้น */
  ownerUserId?: string | null;
}): Promise<StoredFileRow> {
  try {
    const { rows } = await query(
      `INSERT INTO files (filename, original_name, mimetype, size, checksum, relpath, visibility, tenant_id, owner_user_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       RETURNING id, filename, original_name, mimetype, size, checksum, relpath, created_at, updated_at`,
      [
        params.storedName,
        params.originalName,
        params.mimetype,
        params.size,
        params.checksum,
        params.key,
        params.visibility,
        params.tenantId ?? null,
        params.ownerUserId ?? null,
      ]
    );
    return rows[0] as StoredFileRow;
  } catch (error) {
    // Every caller wrote bytes before registering them. A failed INSERT must not leave an orphan.
    try { await deleteStoredFile(params.key); }
    catch (cleanupError) { console.error("[storage] upload cleanup failed:", cleanupError); }
    throw error;
  }
}

/** รับ Web File → เซฟผ่าน storage driver → คืนข้อมูล row ในตาราง files */
export async function persistWebFile(
  file: File,
  renameTo?: string,
  visibility: FileVisibility = "private",
  tenantId?: string | null,
  ownerUserId?: string | null
): Promise<StoredFileRow> {
  const buf = Buffer.from(await file.arrayBuffer());
  const checksum = crypto.createHash("sha256").update(buf).digest("hex");
  const { key, storedName } = buildKey(renameTo || file.name || "file.bin");

  await getStorageDriver().write(key, buf);

  return insertFileRow({
    storedName,
    originalName: file.name || null,
    mimetype: file.type || null,
    size: buf.length,
    checksum,
    key,
    visibility,
    tenantId,
    ownerUserId,
  });
}

export type GraphQLUploadInput = {
  /** graphql-upload and graphql-upload-nextjs use different field names. */
  filename?: string | null;
  fileName?: string | null;
  mimetype?: string | null;
  mimeType?: string | null;
  fileSize?: number | null;
  encoding?: string | null;
  createReadStream: () => NodeJS.ReadableStream;
};

export type PersistUploadOptions = {
  visibility?: FileVisibility;
  tenantId?: string | null;
  ownerUserId?: string | null;
  maxBytes?: number;
  allowedMimeTypes?: readonly string[];
};

function uploadLimitError(maxBytes: number): Error {
  const error = new Error(`File is too large (maximum ${Math.floor(maxBytes / 1024 / 1024)} MB)`);
  error.name = "FileUploadLimitError";
  return error;
}

function limitUploadStream(stream: NodeJS.ReadableStream, maxBytes: number): Readable {
  return Readable.from((async function* () {
    let total = 0;
    for await (const chunk of stream as AsyncIterable<Buffer | Uint8Array | string>) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > maxBytes) throw uploadLimitError(maxBytes);
      yield buf;
    }
  })());
}

/**
 * รับ upload object จาก graphql-upload (มี createReadStream)
 * → เซฟผ่าน storage driver
 */
export async function persistUploadStream(
  upload: GraphQLUploadInput,
  renameTo?: string,
  options: PersistUploadOptions = {}
): Promise<StoredFileRow> {
  const filename = String(upload.filename || upload.fileName || "file.bin");
  const mimetype = String(upload.mimetype || upload.mimeType || "")
    .split(";", 1)[0]
    .trim()
    .toLowerCase();
  const maxBytes = options.maxBytes ?? 25 * 1024 * 1024;
  const declaredSize = Number(upload.fileSize ?? 0);

  if (declaredSize > maxBytes) throw uploadLimitError(maxBytes);
  if (
    options.allowedMimeTypes?.length &&
    !options.allowedMimeTypes.includes(mimetype)
  ) {
    throw new Error("File type is not allowed");
  }

  const stored = await writeWebFileStream(
    limitUploadStream(upload.createReadStream(), maxBytes),
    filename,
    mimetype || null,
    renameTo
  );

  return insertFileRow({
    storedName: stored.filename,
    originalName: stored.original_name,
    mimetype: stored.mimetype,
    size: stored.size,
    checksum: stored.checksum,
    key: stored.relpath,
    visibility: options.visibility ?? "private",
    tenantId: options.tenantId,
    ownerUserId: options.ownerUserId,
  });
}

/**
 * Stream request bytes straight to the configured storage driver without
 * creating a database row. Bulk-upload callers can then register the file and
 * the owning domain row in one database transaction. If that transaction
 * fails, the caller must delete `relpath`.
 */
export async function writeWebFileStream(
  stream: NodeJS.ReadableStream,
  filename: string,
  mimetype?: string | null,
  renameTo?: string
): Promise<PendingStoredFile> {
  const originalName = filename || "file.bin";
  const { key, storedName } = buildKey(renameTo || originalName);
  const { size, checksum } = await getStorageDriver().writeStream(key, stream);

  return {
    filename: storedName,
    original_name: filename || null,
    mimetype: mimetype || null,
    size,
    checksum,
    relpath: key,
  };
}

/**
 * รับ Buffer ที่สร้างขึ้นในเมมโมรี (เช่นไฟล์ report ที่ generate เอง ไม่มี File/stream object
 * ให้ใช้แบบ persistWebFile/persistUploadStream) → เซฟผ่าน driver เดียวกัน → คืน row เดียวกัน
 */
export async function persistBuffer(
  buf: Buffer,
  filename: string,
  mimetype: string | null,
  // ผู้ใช้จริงของฟังก์ชันนี้คือไฟล์รายงานที่ generate เอง ซึ่งมี route ดาวน์โหลด
  // ที่ตรวจ tenant อยู่แล้ว — private เป็นค่าปริยายที่ถูกต้อง
  visibility: FileVisibility = "private",
  tenantId?: string | null,
  // Stored/key name when it must differ from the display name (e.g. Inbox media is recognized by
  // its stored name — lib/bms/storedFileKinds.ts). original_name stays `filename`.
  storageName?: string
): Promise<StoredFileRow> {
  const checksum = crypto.createHash("sha256").update(buf).digest("hex");
  const { key, storedName } = buildKey(storageName || filename);

  await getStorageDriver().write(key, buf);

  return insertFileRow({
    storedName,
    originalName: filename || null,
    mimetype,
    size: buf.length,
    checksum,
    key,
    visibility,
    tenantId,
  });
}

/** อ่านไฟล์ทั้งก้อน (ใช้กับไฟล์ที่รู้ว่าเล็ก เช่น สลิป/รายงานที่จะแนบอีเมล) */
export async function readStoredFile(relpath: string): Promise<Buffer> {
  return getStorageDriver().read(toStorageKey(relpath));
}

/** ลบ bytes ผ่าน storage driver; เรียกซ้ำได้เมื่อ object ถูกลบไปแล้ว */
export async function deleteStoredFile(relpath: string): Promise<void> {
  return getStorageDriver().delete(toStorageKey(relpath));
}

/** คืน null เมื่อไฟล์ไม่มีอยู่ (แปลงเป็น 404 ที่ route ได้ตรง ๆ) */
export async function statStoredFile(relpath: string): Promise<StoredStat | null> {
  return getStorageDriver().stat(toStorageKey(relpath));
}

/** เปิด stream สำหรับส่งออก HTTP (รองรับ Range request) */
export async function openStoredFileStream(
  relpath: string,
  range?: ByteRange
): Promise<Readable> {
  return getStorageDriver().openStream(toStorageKey(relpath), range);
}

/** Hash stored bytes through a bounded stream; no installer is buffered in memory. */
export async function inspectStoredFile(relpath: string): Promise<{ size: number; checksum: string }> {
  const stream = await getStorageDriver().openStream(toStorageKey(relpath));
  const hash = crypto.createHash("sha256");
  let size = 0;
  for await (const chunk of stream as AsyncIterable<Buffer | Uint8Array | string>) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    hash.update(buffer);
  }
  return { size, checksum: hash.digest("hex") };
}

/** สร้าง URL เสิร์ฟไฟล์ (แบบ REST ผ่าน id) */
export function buildFileUrlById(id: number) {
  return `/api/files/${id}`;
}
