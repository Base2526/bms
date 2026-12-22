"use client";

import { useUiText } from "@/lib/useUiText";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Button,
  Card,
  Col,
  Drawer,
  Form,
  Input,
  Modal,
  Row,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
  Upload,
  message,
} from "antd";
import type { UploadFile } from "antd/es/upload/interface";
import {
  CloudUploadOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  InboxOutlined,
  ReloadOutlined,
  UploadOutlined,
} from "@ant-design/icons";
import { useI18n } from "@/lib/i18nContext";
import { inferRetailLocalInstallerIdentity } from "@/lib/bms/retailLocalReleaseFilename";
import { hashRetailLocalInstallerFile } from "@/lib/bms/retailLocalReleaseClientHash";

type Platform = "windows-x64" | "windows-x86-legacy" | "ubuntu-x64" | "macos-arm64" | "macos-x64";
type PackageType = "server-pos" | "server" | "pos";
type Status = "latest" | "supported" | "legacy" | "deprecated" | "hidden";
type Channel = "pilot" | "stable" | "internal";
type AccessLevel = "public" | "trial";

type ReleaseAsset = {
  id: string;
  platform: Platform;
  package_type: PackageType;
  version: string;
  channel: Channel;
  status: Status;
  access_level: AccessLevel;
  is_latest: boolean;
  original_name: string;
  size_bytes: number;
  sha256: string;
  min_os: string;
  release_notes: string;
  created_at: string;
  updated_at: string;
  purged_at: string | null;
  identity_consistent: boolean;
  storage_present: boolean | null;
};

type InferredFileMeta = {
  filename: string;
  platform: Platform | null;
  packageType: PackageType | null;
  version: string | null;
  size: number;
  sha256: string | null;
};

async function jsonRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: init?.body instanceof FormData ? init.headers : { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    cache: "no-store",
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body?.error || `HTTP ${response.status}`);
  return body as T;
}

function formatBytes(value: number) {
  if (!value) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024)));
  return `${(value / 1024 ** index).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

const STATUS_COLORS: Record<Status, string> = {
  latest: "green",
  supported: "blue",
  legacy: "gold",
  deprecated: "default",
  hidden: "red",
};

const PACKAGE_LABELS: Record<PackageType, string> = {
  "server-pos": "Server + POS",
  server: "Server only",
  pos: "POS Desktop only",
};

const ACCESS_LABELS: Record<AccessLevel, string> = {
  public: "Public",
  trial: "Onboarding only",
};

const PLATFORM_LABELS: Record<Platform, string> = {
  "windows-x64": "Windows x64",
  "windows-x86-legacy": "Windows x86 Legacy (POS only)",
  "ubuntu-x64": "Ubuntu x64",
  "macos-arm64": "macOS Apple Silicon",
  "macos-x64": "macOS Intel",
};

function defaultMinOs(platform: Platform | null, packageType: PackageType | null): string {
  if (packageType === "pos") {
    if (platform === "windows-x86-legacy") return "Windows 10 x86 LTSC/ESU · legacy POS only";
    if (platform === "windows-x64") return "Windows x64";
    if (platform === "ubuntu-x64") return "Ubuntu x64 with Secret Service or KWallet";
    if (platform === "macos-arm64") return "macOS 12 Monterey / Apple Silicon";
    if (platform === "macos-x64") return "macOS 12 Monterey / Intel";
  }
  if (platform === "windows-x64") return "Windows 11 Pro x64";
  if (platform === "ubuntu-x64") return "Ubuntu 24.04 LTS x64";
  if (platform === "macos-arm64") return "macOS 15 Sequoia / Apple Silicon";
  if (platform === "macos-x64") return "macOS 15 Sequoia / Intel";
  return "";
}

export default function RetailLocalReleasesPage() {
  const uiText = useUiText();
  const { lang } = useI18n();
  const th = lang === "th";
  const [rows, setRows] = useState<ReleaseAsset[]>([]);
  const [showHidden, setShowHidden] = useState(false);
  const [loading, setLoading] = useState(true);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [hashing, setHashing] = useState(false);
  const [editing, setEditing] = useState<ReleaseAsset | null>(null);
  const [saving, setSaving] = useState(false);
  const [purging, setPurging] = useState<ReleaseAsset | null>(null);
  const [purgeLoading, setPurgeLoading] = useState(false);
  const [fileList, setFileList] = useState<UploadFile[]>([]);
  const [inferredFile, setInferredFile] = useState<InferredFileMeta | null>(null);
  const [uploadForm] = Form.useForm();
  const [editForm] = Form.useForm();
  const hashGeneration = useRef(0);
  const hashAbort = useRef<AbortController | null>(null);
  const uploadPlatform = Form.useWatch("platform", uploadForm);
  const uploadPackageType = Form.useWatch("packageType", uploadForm);
  const macUploadExtension = uploadPackageType === "pos" ? ".dmg" : ".pkg";

  const copy = th ? {
    title: "Retail Local Releases",
    subtitle: "อัปโหลดตัวติดตั้งและจัดการ version ที่หน้าเว็บใช้ดาวน์โหลด",
    upload: "อัปโหลด release",
    refresh: "รีเฟรช",
    platform: "ระบบ",
    packageType: "ประเภทติดตั้ง",
    version: "เวอร์ชัน",
    status: "สถานะ",
    access: "การเข้าถึง",
    channel: "ช่องทาง",
    file: "ไฟล์",
    size: "ขนาด",
    checksum: "SHA-256",
    minOs: "OS ขั้นต่ำ",
    notes: "Release notes",
    notesHint: "ระบุสิ่งที่ user ต้องรู้ก่อนกด update: downtime/restart, backup, migration risk, rollback/restore และช่องทาง support",
    created: "สร้างเมื่อ",
    actions: "จัดการ",
    latest: "Latest",
    showHidden: "แสดงรายการ hidden",
    trialLock: "แจกผ่าน Onboarding",
    save: "บันทึก",
    download: "ทดสอบดาวน์โหลด",
    uploadHint: "Server/แพ็กเกจรวมใช้ .exe, .deb หรือ .pkg ส่วน Windows x86 Legacy รับเฉพาะ POS Desktop .exe และ POS Desktop บน macOS ใช้ .dmg",
    filePackageMismatch: "ชื่อไฟล์ installer ไม่ตรงกับประเภทติดตั้งที่เลือก กรุณาเลือกไฟล์หรือประเภทติดตั้งใหม่",
    publicRule: "Latest แยกตามระบบและประเภทติดตั้ง แพ็กเกจทุกประเภทเลือก Public เพื่อแสดงในหน้าดาวน์โหลด หรือ Onboarding only เพื่อส่งให้ผู้รับที่ระบุได้",
    inferred: "อ่านจากไฟล์",
    inferredHint: "ระบบตรวจชื่อมาตรฐานและคำนวณ SHA-256 แบบ streaming ก่อนอัปโหลด โดยไม่โหลดไฟล์ทั้งก้อนเข้า memory",
    checksumPending: "กำลังคำนวณ...",
    checksumFailed: "คำนวณ SHA-256 ไม่สำเร็จ กรุณาเลือกไฟล์ใหม่",
    saved: "บันทึกแล้ว",
    uploaded: "อัปโหลดแล้ว",
    deleteFile: "ลบไฟล์",
    filePurged: "ลบไฟล์แล้ว",
    deleteTitle: "ลบไฟล์ตัวติดตั้งถาวร?",
    deleteWarning: "การลบนี้ย้อนกลับไม่ได้ ลิงก์ดาวน์โหลดที่อ้าง release นี้จะใช้ไม่ได้ แต่ระบบจะเก็บ metadata และ audit ไว้ตรวจย้อนหลัง",
    deleteSpace: "พื้นที่ที่คาดว่าจะคืน",
    deleteConfirm: "ลบไฟล์และคืนพื้นที่",
    deleted: "ลบไฟล์แล้ว คืนพื้นที่ประมาณ {size}",
    hideBeforeDelete: "เปลี่ยนสถานะเป็น hidden และบันทึกก่อน จึงจะลบไฟล์ได้",
    identityIssue: "ข้อมูลไฟล์ไม่ตรงกัน—ห้าม publish; เก็บ hidden และอัปโหลดไฟล์ที่ถูกต้องใหม่",
  } : {
    title: "Retail Local releases",
    subtitle: "Upload installers and manage the versions used by the public download page.",
    upload: "Upload release",
    refresh: "Refresh",
    platform: "Platform",
    packageType: "Package type",
    version: "Version",
    status: "Status",
    access: "Access",
    channel: "Channel",
    file: "File",
    size: "Size",
    checksum: "SHA-256",
    minOs: "Minimum OS",
    notes: "Release notes",
    notesHint: "Include what the operator must know before pressing update: downtime/restart, backup, migration risk, rollback/restore, and support notes.",
    created: "Created",
    actions: "Actions",
    latest: "Latest",
    showHidden: "Show hidden releases",
    trialLock: "Onboarding only",
    save: "Save",
    download: "Test download",
    uploadHint: "Server and combined packages use .exe, .deb or .pkg. Windows x86 Legacy accepts POS Desktop .exe only; macOS POS Desktop uses .dmg.",
    filePackageMismatch: "The installer filename does not match the selected package type. Select the correct file or package type.",
    publicRule: "Latest is tracked per platform and package type. Any package may be Public or Onboarding only; first-install activation remains separate from download access.",
    inferred: "Read from file",
    inferredHint: "The form validates the canonical filename and streams the file through SHA-256 before upload without loading it all into memory.",
    checksumPending: "calculating...",
    checksumFailed: "SHA-256 calculation failed. Select the file again.",
    saved: "Saved",
    uploaded: "Uploaded",
    deleteFile: "Delete file",
    filePurged: "File deleted",
    deleteTitle: "Permanently delete this installer file?",
    deleteWarning: "This cannot be undone. Downloads pinned to this release will fail, while its metadata and audit history remain available.",
    deleteSpace: "Estimated space reclaimed",
    deleteConfirm: "Delete file and reclaim space",
    deleted: "File deleted; approximately {size} reclaimed",
    hideBeforeDelete: "Set the release to hidden and save it before deleting the file.",
    identityIssue: "File identity is inconsistent—do not publish it; keep it hidden and upload the correct file again.",
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await jsonRequest<{ releases: ReleaseAsset[] }>("/api/admin/retail-local/releases");
      setRows(result.releases);
    } catch (error) {
      message.error(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => () => {
    hashAbort.current?.abort();
    hashAbort.current = null;
    hashGeneration.current += 1;
  }, []);

  const visibleRows = useMemo(
    () => showHidden ? rows : rows.filter((row) => row.status !== "hidden"),
    [rows, showHidden],
  );

  const latestByPlatform = useMemo(() => {
    const result = new Map<string, ReleaseAsset>();
    rows.filter((row) => {
      const identity = inferRetailLocalInstallerIdentity(row.original_name);
      return row.is_latest && row.status === "latest" && !row.purged_at
        && row.identity_consistent
        && identity?.platform === row.platform
        && identity.packageType === row.package_type
        && identity.version === row.version;
    }).forEach((row) => result.set(`${row.platform}:${row.package_type}`, row));
    return result;
  }, [rows]);

  const openUpload = () => {
    hashAbort.current?.abort();
    hashAbort.current = null;
    hashGeneration.current += 1;
    setHashing(false);
    uploadForm.resetFields();
    setFileList([]);
    setInferredFile(null);
    setUploadOpen(true);
  };

  const closeUpload = () => {
    hashAbort.current?.abort();
    hashAbort.current = null;
    hashGeneration.current += 1;
    setHashing(false);
    setUploadOpen(false);
    uploadForm.resetFields();
    setFileList([]);
    setInferredFile(null);
  };

  const submitUpload = async () => {
    const values = await uploadForm.validateFields();
    const file = fileList[0]?.originFileObj;
    if (!file) {
      message.error(copy.file);
      return;
    }
    const identity = inferRetailLocalInstallerIdentity(file.name);
    if (!identity || identity.packageType !== values.packageType
      || identity.platform !== values.platform || identity.version !== values.version
      || !inferredFile?.sha256 || hashing) {
      message.error(copy.filePackageMismatch);
      return;
    }

    const body = new FormData();
    body.set("platform", values.platform);
    body.set("packageType", values.packageType);
    body.set("version", values.version);
    body.set("channel", values.channel);
    body.set("status", values.status);
    body.set("accessLevel", values.accessLevel);
    body.set("isLatest", values.isLatest ? "true" : "false");
    body.set("minOs", values.minOs);
    body.set("releaseNotes", values.releaseNotes || "");
    body.set("sha256", inferredFile.sha256);
    // Keep the small metadata first so the streaming parser can validate it
    // while the installer is sent directly to storage.
    body.set("file", file);

    setUploading(true);
    try {
      await jsonRequest("/api/admin/retail-local/releases-upload", { method: "POST", body });
      message.success(copy.uploaded);
      closeUpload();
      await load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : String(error));
    } finally {
      setUploading(false);
    }
  };

  const handleUploadChange = async (nextList: UploadFile[]) => {
    hashAbort.current?.abort();
    hashAbort.current = null;
    const generation = ++hashGeneration.current;
    const next = nextList.slice(-1);
    setFileList(next);
    const file = next[0]?.originFileObj;
    if (!file) {
      setHashing(false);
      setInferredFile(null);
      uploadForm.setFieldsValue({ platform: undefined, packageType: undefined, version: undefined, minOs: undefined });
      return;
    }

    const identity = inferRetailLocalInstallerIdentity(file.name);
    const platform = identity?.platform ?? null;
    const packageType = identity?.packageType ?? null;
    const version = identity?.version ?? null;
    // Clear identity from the previous file before inferring the new one.
    uploadForm.setFieldsValue({
      platform: platform ?? undefined,
      packageType: packageType ?? undefined,
      version: version ?? undefined,
      minOs: platform && packageType ? defaultMinOs(platform, packageType) : undefined,
      accessLevel: packageType ? "public" : undefined,
    });
    setInferredFile({
      filename: file.name,
      platform,
      packageType,
      version,
      size: file.size,
      sha256: null,
    });
    if (!identity) {
      setHashing(false);
      return;
    }
    const controller = new AbortController();
    hashAbort.current = controller;
    setHashing(true);
    try {
      const checksum = await hashRetailLocalInstallerFile(file, controller.signal);
      if (hashGeneration.current !== generation) return;
      setInferredFile((current) => current?.filename === file.name ? { ...current, sha256: checksum } : current);
    } catch (error) {
      if (hashGeneration.current === generation) {
        setInferredFile((current) => current?.filename === file.name ? { ...current, sha256: null } : current);
        if (!(error instanceof DOMException && error.name === "AbortError")) message.error(copy.checksumFailed);
      }
    } finally {
      if (hashGeneration.current === generation) {
        hashAbort.current = null;
        setHashing(false);
      }
    }
  };

  const openEdit = (row: ReleaseAsset) => {
    setEditing(row);
    editForm.setFieldsValue({
      status: row.status,
      accessLevel: row.access_level,
      isLatest: row.is_latest,
      minOs: row.min_os,
      releaseNotes: row.release_notes,
    });
  };

  const saveEdit = async () => {
    if (!editing) return;
    const values = await editForm.validateFields();
    setSaving(true);
    try {
      await jsonRequest(`/api/admin/retail-local/releases/${editing.id}`, {
        method: "PATCH",
        body: JSON.stringify(values),
      });
      message.success(copy.saved);
      setEditing(null);
      await load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };

  const purgeFile = async () => {
    if (!purging) return;
    setPurgeLoading(true);
    try {
      const result = await jsonRequest<{ freedBytes: number }>(`/api/admin/retail-local/releases/${purging.id}`, {
        method: "DELETE",
        body: JSON.stringify({
          confirmation: "PURGE-RETAIL-LOCAL-RELEASE-FILE",
          releaseId: purging.id,
        }),
      });
      message.success(copy.deleted.replace("{size}", formatBytes(result.freedBytes)));
      setPurging(null);
      await load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : String(error));
    } finally {
      setPurgeLoading(false);
    }
  };

  return (
    <main style={{ padding: "clamp(12px, 3vw, 24px)", minWidth: 0 }}>
      <Space direction="vertical" size={20} style={{ width: "100%" }}>
        <Row justify="space-between" align="middle" gutter={[16, 16]}>
          <Col>
            <Typography.Title level={2} style={{ marginBottom: 4 }}>{copy.title}</Typography.Title>
            <Typography.Text type="secondary">{copy.subtitle}</Typography.Text>
          </Col>
          <Col>
            <Space wrap>
              <Button href="/admin/retail-local-runtime-releases" icon={<CloudUploadOutlined />}>
                {uiText("admin_ui.en_managed_runtime_files_96b15")}</Button>
              <Button icon={<ReloadOutlined />} onClick={() => load()} loading={loading}>{copy.refresh}</Button>
              <Button type="primary" icon={<UploadOutlined />} onClick={openUpload}>{copy.upload}</Button>
            </Space>
          </Col>
        </Row>

        <Alert showIcon closable type="info" message={copy.publicRule} />

        <Row gutter={[16, 16]}>
          {(Object.keys(PLATFORM_LABELS) as Platform[]).map((platform) => (
            <Col xs={24} lg={8} key={platform}>
              <Card size="small" title={PLATFORM_LABELS[platform]}>
                <Space direction="vertical" size={10} style={{ width: "100%" }}>
                  {(platform === "windows-x86-legacy"
                    ? (["pos"] as PackageType[])
                    : (Object.keys(PACKAGE_LABELS) as PackageType[])
                  ).map((packageType) => {
                    const release = latestByPlatform.get(`${platform}:${packageType}`);
                    return (
                      <div key={packageType} style={{ display: "grid", gap: 2, minWidth: 0 }}>
                        <Typography.Text strong>{PACKAGE_LABELS[packageType]}</Typography.Text>
                        <Typography.Text type="secondary" ellipsis title={release?.original_name}>
                          {release ? `${release.version} · ${release.original_name}` : uiText("admin_ui.en_not_published_40081")}
                        </Typography.Text>
                      </div>
                    );
                  })}
                </Space>
              </Card>
            </Col>
          ))}
        </Row>

        <Space align="center"><Switch checked={showHidden} onChange={setShowHidden} /><Typography.Text>{copy.showHidden}</Typography.Text></Space>

        <Table
          rowKey="id"
          loading={loading}
          dataSource={visibleRows}
          scroll={{ x: 1240 }}
          columns={[
            {
              title: copy.version,
              dataIndex: "version",
              width: 150,
              render: (value, row) => (
                <Space direction="vertical" size={0}>
                  <Typography.Text strong>{value}</Typography.Text>
                  {row.is_latest && <Tag color="green">{copy.latest}</Tag>}
                  {!row.identity_consistent && <Tag color="red">{copy.identityIssue}</Tag>}
                </Space>
              ),
            },
            { title: copy.platform, dataIndex: "platform", width: 190, render: (value: Platform) => PLATFORM_LABELS[value] },
            { title: copy.packageType, dataIndex: "package_type", width: 150, render: (value: PackageType) => PACKAGE_LABELS[value] },
            { title: copy.status, dataIndex: "status", width: 120, render: (value: Status) => <Tag color={STATUS_COLORS[value]}>{value}</Tag> },
            { title: copy.access, dataIndex: "access_level", width: 130, render: (value: AccessLevel) => <Tag color={value === "trial" ? "purple" : "blue"}>{ACCESS_LABELS[value]}</Tag> },
            { title: copy.channel, dataIndex: "channel", width: 100 },
            { title: copy.file, dataIndex: "original_name", width: 260, ellipsis: true },
            {
              title: copy.size,
              dataIndex: "size_bytes",
              width: 120,
              render: (value: number, row: ReleaseAsset) => row.purged_at
                ? <Typography.Text type="secondary" delete>{formatBytes(value)}</Typography.Text>
                : formatBytes(value),
            },
            { title: copy.checksum, dataIndex: "sha256", width: 220, render: (value: string) => <Typography.Text code copyable={{ text: value }}>{value.slice(0, 16)}...</Typography.Text> },
            { title: copy.minOs, dataIndex: "min_os", width: 220, ellipsis: true },
            { title: copy.created, dataIndex: "created_at", width: 170, render: (value: string) => new Date(value).toLocaleString(uiText.locale) },
            {
              title: copy.actions,
              width: 330,
              fixed: "right",
              render: (_, row) => (
                <Space>
                  <Button
                    size="small"
                    icon={<EditOutlined />}
                    disabled={Boolean(row.purged_at)}
                    onClick={() => openEdit(row)}
                  >
                    {copy.save}
                  </Button>
                  {row.status !== "hidden" && (
                    <Button size="small" icon={<DownloadOutlined />} href={`/api/retail-local/download/${row.id}`}>
                      {copy.download}
                    </Button>
                  )}
                  {row.purged_at ? (
                    <Tag icon={<DeleteOutlined />}>{copy.filePurged}</Tag>
                  ) : (
                    <Tooltip title={row.status === "hidden" && !row.is_latest ? undefined : copy.hideBeforeDelete}>
                      <span>
                        <Button
                          danger
                          size="small"
                          icon={<DeleteOutlined />}
                          disabled={row.status !== "hidden" || row.is_latest}
                          onClick={() => setPurging(row)}
                        >
                          {copy.deleteFile}
                        </Button>
                      </span>
                    </Tooltip>
                  )}
                </Space>
              ),
            },
          ]}
        />
      </Space>

      <Modal
        title={copy.deleteTitle}
        open={Boolean(purging)}
        onCancel={() => { if (!purgeLoading) setPurging(null); }}
        onOk={purgeFile}
        okText={copy.deleteConfirm}
        okButtonProps={{ danger: true }}
        cancelButtonProps={{ disabled: purgeLoading }}
        confirmLoading={purgeLoading}
        destroyOnClose
      >
        {purging && (
          <Space direction="vertical" size={12} style={{ width: "100%" }}>
            <Alert closable showIcon type="error" message={copy.deleteWarning} />
            <Typography.Text strong>{purging.original_name}</Typography.Text>
            <Typography.Text>
              {purging.version} · {PLATFORM_LABELS[purging.platform]} · {PACKAGE_LABELS[purging.package_type]}
            </Typography.Text>
            <Typography.Text>
              {copy.deleteSpace}: <Typography.Text strong>{formatBytes(purging.size_bytes)}</Typography.Text>
            </Typography.Text>
          </Space>
        )}
      </Modal>

      <Modal
        title={copy.upload}
        open={uploadOpen}
        onCancel={closeUpload}
        onOk={submitUpload}
        confirmLoading={uploading}
        okButtonProps={{ disabled: hashing || !inferredFile?.sha256 }}
        okText={copy.upload}
        width={720}
      >
        <Alert closable showIcon type="warning" message={copy.uploadHint} style={{ marginBottom: 16 }} />
        <Form form={uploadForm} layout="vertical" initialValues={{ platform: "windows-x64", packageType: "server-pos", accessLevel: "public", channel: "pilot", status: "supported", isLatest: false }}>
          <Row gutter={12}>
            <Col xs={24} sm={8}>
              <Form.Item name="platform" label={copy.platform} rules={[{ required: true }]}>
                <Select
                  disabled={Boolean(inferredFile)}
                  options={[
                  { value: "windows-x64", label: "Windows x64 (.exe)" },
                  { value: "windows-x86-legacy", label: uiText("admin_ui.en_windows_x86_legacy_pos_only_exe_b60d3") },
                  { value: "ubuntu-x64", label: "Ubuntu x64 (.deb)" },
                  { value: "macos-arm64", label: `macOS Apple Silicon (${macUploadExtension})` },
                  { value: "macos-x64", label: `macOS Intel (${macUploadExtension})` },
                  ]}
                  onChange={(value: Platform) => {
                    if (value === "windows-x86-legacy") {
                      uploadForm.setFieldsValue({
                        packageType: "pos",
                        accessLevel: "public",
                        minOs: defaultMinOs(value, "pos"),
                      });
                    }
                  }}
                />
              </Form.Item>
            </Col>
            <Col xs={24} sm={8}>
              <Form.Item name="packageType" label={copy.packageType} rules={[{ required: true }]}>
                <Select
                  disabled={Boolean(inferredFile)}
                  options={(uploadPlatform === "windows-x86-legacy"
                    ? (["pos"] as PackageType[])
                    : (Object.keys(PACKAGE_LABELS) as PackageType[])
                  ).map((value) => ({ value, label: PACKAGE_LABELS[value] }))}
                  onChange={() => {
                    uploadForm.setFieldValue("accessLevel", "public");
                  }}
                />
              </Form.Item>
            </Col>
            <Col xs={24} sm={8}>
              <Form.Item name="version" label={copy.version} rules={[{ required: true }]}>
                <Input disabled={Boolean(inferredFile)} placeholder="0.3.0-internal.1" />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col xs={24} sm={8}>
              <Form.Item name="channel" label={copy.channel} rules={[{ required: true }]}>
                <Select options={["pilot", "stable", "internal"].map((value) => ({ value, label: value }))} />
              </Form.Item>
            </Col>
            <Col xs={24} sm={8}>
              <Form.Item name="status" label={copy.status} rules={[{ required: true }]}>
                <Select options={["supported", "legacy", "deprecated", "hidden"].map((value) => ({ value, label: value }))} />
              </Form.Item>
            </Col>
            <Col xs={24} sm={8}>
              <Form.Item name="accessLevel" label={copy.access} rules={[{ required: true }]}>
                <Select
                  options={(Object.keys(ACCESS_LABELS) as AccessLevel[]).map((value) => ({ value, label: ACCESS_LABELS[value] }))}
                />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col xs={24} sm={8}>
              <Form.Item name="isLatest" label={copy.latest} valuePropName="checked">
                <Switch />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="minOs" label={copy.minOs} rules={[{ required: true }]}>
            <Input placeholder="Windows 11 Pro x64 / Ubuntu 24.04 LTS x64 / macOS 15 Apple Silicon" />
          </Form.Item>
          <Form.Item name="releaseNotes" label={copy.notes} extra={copy.notesHint}>
            <Input.TextArea rows={4} />
          </Form.Item>
          <Upload.Dragger
            beforeUpload={() => false}
            maxCount={1}
            fileList={fileList}
            onChange={(info) => void handleUploadChange(info.fileList)}
          >
            <p className="ant-upload-drag-icon"><InboxOutlined /></p>
            <p className="ant-upload-text">{copy.file}</p>
          </Upload.Dragger>
          {inferredFile && (
            <Alert
              showIcon
              closable
              type="success"
              style={{ marginTop: 16 }}
              message={copy.inferred}
              description={(
                <Space direction="vertical" size={4}>
                  <Typography.Text>{copy.inferredHint}</Typography.Text>
                  <Typography.Text code>{inferredFile.filename}</Typography.Text>
                  <Typography.Text>{copy.platform}: {inferredFile.platform ?? "-"}</Typography.Text>
                  <Typography.Text>{copy.packageType}: {inferredFile.packageType ? PACKAGE_LABELS[inferredFile.packageType] : "-"}</Typography.Text>
                  <Typography.Text>{copy.version}: {inferredFile.version ?? "-"}</Typography.Text>
                  <Typography.Text>{copy.size}: {formatBytes(inferredFile.size)}</Typography.Text>
                  <Typography.Text copyable={inferredFile.sha256 ? { text: inferredFile.sha256 } : false}>
                    {copy.checksum}: {inferredFile.sha256 ? `${inferredFile.sha256.slice(0, 24)}...` : copy.checksumPending}
                  </Typography.Text>
                </Space>
              )}
            />
          )}
        </Form>
      </Modal>

      <Drawer
        title={editing ? `${copy.version} ${editing.version}` : copy.save}
        open={!!editing}
        onClose={() => setEditing(null)}
        width="min(520px, 100vw)"
        extra={<Button type="primary" onClick={saveEdit} loading={saving}>{copy.save}</Button>}
      >
        <Form form={editForm} layout="vertical">
          <Form.Item name="status" label={copy.status} rules={[{ required: true }]}>
            <Select options={["latest", "supported", "legacy", "deprecated", "hidden"].map((value) => ({ value, label: value }))} />
          </Form.Item>
          <Form.Item name="accessLevel" label={copy.access} rules={[{ required: true }]}>
            <Select
              options={(Object.keys(ACCESS_LABELS) as AccessLevel[]).map((value) => ({ value, label: ACCESS_LABELS[value] }))}
            />
          </Form.Item>
          <Form.Item name="isLatest" label={copy.latest} valuePropName="checked">
            <Switch />
          </Form.Item>
          <Form.Item name="minOs" label={copy.minOs} rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="releaseNotes" label={copy.notes} extra={copy.notesHint}>
            <Input.TextArea rows={8} />
          </Form.Item>
        </Form>
      </Drawer>
    </main>
  );
}
