"use client";

import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import { Alert, Button, Card, Input, Popconfirm, Select, Space, Tag, Typography } from "antd";
import { DownloadOutlined, UploadOutlined } from "@ant-design/icons";
import { hashKioskInstaller, parseWindowsKioskInstallerName } from "./kioskInstallerFile";
import { readKioskAdminResponse } from "./kioskAdminResponse";

type Release = {
  id: string; version: string; channel: "pilot" | "stable"; status: "DRAFT" | "PUBLISHED" | "HIDDEN";
  filename: string; sizeBytes: number; sha256: string; signatureStatus: "VALID" | "INVALID" | "UNAVAILABLE";
  signerThumbprint: string | null;
  minimumOs: string; releaseNotes: string; publishedAt: string | null;
};
type Verification = {
  releaseId: string; integrity: boolean; formatValid: boolean;
  signatureStatus: "VALID" | "INVALID" | "UNAVAILABLE";
  signerThumbprint: string | null; signerApproved: boolean;
  ready: boolean; reason: string;
};

class InstallDisplayError extends Error {}

function installReadError(status: number, en: boolean, drafts = false): string {
  if (status === 401) return en ? "Session expired. Sign in again to view installers." : "เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่เพื่อดูไฟล์ติดตั้ง";
  if (status === 403) return drafts
    ? (en ? "No permission to view release drafts." : "ไม่มีสิทธิ์ดูรายการ release draft")
    : (en ? "You cannot view installers for this branch." : "ไม่มีสิทธิ์ดูไฟล์ติดตั้งของสาขานี้");
  if (status === 404) return en ? "Branch not found or inactive. Select a branch again." : "ไม่พบสาขาหรือสาขาไม่เปิดใช้งาน กรุณาเลือกสาขาใหม่";
  if (status === 400) return en ? "Branch selection is invalid. Refresh the branch list." : "ข้อมูลสาขาไม่ถูกต้อง กรุณารีเฟรชรายการสาขา";
  if (status === 429) return en ? "Too many requests. Wait and refresh again." : "เรียกข้อมูลถี่เกินไป กรุณารอแล้วรีเฟรชอีกครั้ง";
  return drafts
    ? (en ? "Could not load release drafts. Ask your manager to check." : "อ่านรายการ release draft ไม่ได้ กรุณาให้ผู้จัดการตรวจสอบ")
    : (en ? "Installer status is unavailable. Refresh or ask your manager to check."
      : "อ่านสถานะไฟล์ติดตั้งไม่ได้ กรุณารีเฟรชหรือให้ผู้จัดการตรวจสอบ");
}

const platformLabel = {
  windows: "Windows",
  mac: "macOS",
  linux: "Linux",
};

function verificationMessage(result: Verification, en: boolean): string {
  if (result.reason === "READY") return en ? "Verified by the server; ready for branch publishing."
    : "server ตรวจผ่านแล้ว พร้อมให้ยืนยันการเผยแพร่แก่สาขา";
  if (result.reason === "CHECKSUM_MISMATCH") return en ? "Stored file checksum does not match."
    : "SHA-256 ของไฟล์ที่เก็บไม่ตรง";
  if (result.reason === "INVALID_INSTALLER_FORMAT") return en ? "Stored file is not a Windows NSIS installer."
    : "ไฟล์ที่เก็บไม่ใช่ตัวติดตั้ง Windows NSIS";
  if (result.reason === "SIGNER_NOT_APPROVED") return en ? "Signer is not in the server allowlist."
    : "ผู้ลงนามไม่อยู่ในรายการที่ server อนุมัติ";
  return en ? "Authenticode signature is invalid or cannot be verified here."
    : "ลายเซ็น Authenticode ไม่ผ่านหรือยังตรวจไม่ได้บน server นี้";
}

export default function KioskDesktopInstall({ locationId, lang }: {
  locationId: string | null; lang: "th" | "en";
}) {
  const en = lang === "en";
  const [release, setRelease] = useState<Release | null>(null);
  const [branchReleaseKnown, setBranchReleaseKnown] = useState(false);
  const [publisherReleases, setPublisherReleases] = useState<Release[]>([]);
  const [canPublish, setCanPublish] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [version, setVersion] = useState("");
  const [sha256, setSha256] = useState("");
  const [minimumOs, setMinimumOs] = useState("Windows 10 x64");
  const [notes, setNotes] = useState("");
  const [channel, setChannel] = useState<"pilot" | "stable">("pilot");
  const [selectedOs, setSelectedOs] = useState<"windows" | "macos" | "linux">("windows");
  const [hashing, setHashing] = useState(false);
  const [hashProgress, setHashProgress] = useState(0);
  const [fileError, setFileError] = useState("");
  const [selectedFileName, setSelectedFileName] = useState("");
  const [selectedFileSize, setSelectedFileSize] = useState(0);
  const [verification, setVerification] = useState<Record<string, Verification>>({});
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const hashController = useRef<AbortController | null>(null);
  const currentLocation = useRef(locationId);
  currentLocation.current = locationId;
  const refreshSequence = useRef(0);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    const requestedLocation = locationId;
    const sequence = ++refreshSequence.current;
    const isCurrent = () => !signal?.aborted && currentLocation.current === requestedLocation
      && refreshSequence.current === sequence;
    if (!isCurrent()) return;
    setVerification({});
    if (!requestedLocation) {
      setRelease(null); setBranchReleaseKnown(false); setPublisherReleases([]); setCanPublish(false); setError(""); setLoading(false); return;
    }
    setLoading(true); setError(""); setCanPublish(false); setBranchReleaseKnown(false);
    let branchRelease: Release | null = null;
    try {
      const response = await fetch(`/api/bms/kiosk-desktop-releases?locationId=${encodeURIComponent(requestedLocation)}`,
        { cache: "no-store", signal });
      const result = await readKioskAdminResponse(response);
      if (!isCurrent()) return;
      if (result.kind === "http") throw new InstallDisplayError(installReadError(result.status, en));
      if (result.kind === "invalid" || typeof result.body.canPublish !== "boolean"
        || !("release" in result.body) || (result.body.release !== null
          && (typeof result.body.release !== "object" || !result.body.release
            || typeof (result.body.release as Release).id !== "string"))) {
        throw new InstallDisplayError(en ? "Installer response is invalid. Refresh and try again."
          : "ข้อมูลไฟล์ติดตั้งที่ได้รับไม่ถูกต้อง กรุณารีเฟรช");
      }
      branchRelease = result.body.release as Release | null;
      setRelease(branchRelease);
      setBranchReleaseKnown(true);
      setCanPublish(result.body.canPublish);
      if (result.body.canPublish) {
        const admin = await fetch("/api/admin/kiosk-desktop-releases", { cache: "no-store", signal });
        const adminResult = await readKioskAdminResponse(admin);
        if (!isCurrent()) return;
        if (adminResult.kind === "http") throw new InstallDisplayError(installReadError(adminResult.status, en, true));
        if (adminResult.kind === "invalid" || !Array.isArray(adminResult.body.releases)) {
          throw new InstallDisplayError(en ? "Release draft response is invalid. Refresh and try again."
            : "ข้อมูล release draft ที่ได้รับไม่ถูกต้อง กรุณารีเฟรช");
        }
        setPublisherReleases(adminResult.body.releases as Release[]);
      } else setPublisherReleases([]);
    } catch (cause) {
      if (isCurrent()) {
        setRelease(branchRelease);
        setPublisherReleases([]);
        setError(cause instanceof InstallDisplayError ? cause.message
          : (en ? "Network error. Check your connection and refresh installer status."
            : "เชื่อมต่อไม่ได้ กรุณาตรวจอินเทอร์เน็ตแล้วรีเฟรชสถานะไฟล์ติดตั้ง"));
      }
    } finally { if (isCurrent()) setLoading(false); }
  }, [locationId, en]);

  useEffect(() => {
    const controller = new AbortController();
    setRelease(null); setBranchReleaseKnown(false); setPublisherReleases([]); setFile(null); setError("");
    setVersion(""); setSha256(""); setFileError(""); setHashing(false);
    setSelectedFileName(""); setSelectedFileSize(0); setBusy(false); setVerifyingId(null);
    void refresh(controller.signal);
    return () => { controller.abort(); hashController.current?.abort(); };
  }, [refresh]);

  async function download() {
    if (!locationId || !release || busy) return;
    setBusy(true); setError("");
    const href = `/api/bms/kiosk-desktop-releases/${encodeURIComponent(release.id)}/download?locationId=${encodeURIComponent(locationId)}`;
    try {
      const response = await fetch(href, { method: "HEAD", cache: "no-store" });
      if (!response.ok) throw new InstallDisplayError(response.status === 401
        ? (en ? "Session expired. Sign in again to download." : "เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่ก่อนดาวน์โหลด")
        : response.status === 403
          ? (en ? "No permission to download for this branch." : "ไม่มีสิทธิ์ดาวน์โหลดไฟล์ของสาขานี้")
        : response.status === 429
        ? (en ? "Too many downloads. Wait and try again." : "ดาวน์โหลดถี่เกินไป กรุณารอแล้วลองใหม่")
        : response.status === 503
          ? (en ? "Installer verification is unavailable. Ask staff to check the release." : "ตรวจไฟล์ติดตั้งไม่ได้ กรุณาให้ผู้ดูแลตรวจ release")
          : (en ? "This installer is no longer available. Refresh the list." : "ไฟล์นี้ไม่พร้อมให้ดาวน์โหลดแล้ว กรุณารีเฟรชรายการ"));
      const link = document.createElement("a");
      link.href = href;
      link.download = release.filename;
      document.body.append(link);
      link.click();
      link.remove();
    } catch (cause) { setError(cause instanceof InstallDisplayError ? cause.message :
      (en ? "Download failed. Ask staff to check." : "ดาวน์โหลดไม่สำเร็จ กรุณาให้ผู้ดูแลตรวจสอบ")); }
    finally { setBusy(false); }
  }

  async function upload() {
    if (!file || hashing || selectedOs !== "windows" || !/^[0-9a-f]{64}$/i.test(sha256)
      || parseWindowsKioskInstallerName(file.name)?.version !== version.trim()
      || !version || !minimumOs || busy) return;
    setBusy(true); setError("");
    const form = new FormData();
    const requestedLocation = locationId;
    form.append("version", version.trim()); form.append("channel", channel);
    form.append("sha256", sha256.trim().toLowerCase()); form.append("minOs", minimumOs.trim());
    form.append("releaseNotes", notes.trim()); form.append("file", file);
    try {
      const response = await fetch("/api/admin/kiosk-desktop-releases-upload", { method: "POST", body: form });
      const result = await readKioskAdminResponse(response);
      if (currentLocation.current !== requestedLocation) return;
      if (result.kind === "http") throw new InstallDisplayError(result.status === 401 || result.status === 403
        ? installReadError(result.status, en, true)
        : result.status === 429
          ? (en ? "Too many uploads. Wait before trying again." : "อัปโหลดถี่เกินไป กรุณารอก่อนลองใหม่")
          : (en ? "Upload rejected. Check the filename, checksum and version, then ask IT if it continues."
            : "อัปโหลดไม่ผ่าน กรุณาตรวจชื่อไฟล์ SHA-256 และเวอร์ชัน หากยังไม่ผ่านให้ IT ตรวจสอบ"));
      if (result.kind === "invalid" || !result.body.release || typeof result.body.release !== "object"
        || typeof (result.body.release as Release).id !== "string") throw new InstallDisplayError(en
        ? "Upload result is uncertain. Check the draft list before uploading again."
        : "ยังไม่ทราบผลอัปโหลด กรุณาตรวจรายการ draft ก่อนอัปโหลดซ้ำ");
      setFile(null); setVersion(""); setSha256(""); setNotes("");
      setSelectedFileName(""); setSelectedFileSize(0);
      await refresh();
    } catch (cause) { if (currentLocation.current === requestedLocation) setError(cause instanceof InstallDisplayError ? cause.message :
      (en ? "Could not confirm the upload. Check the draft list before trying again."
        : "ยืนยันผลอัปโหลดไม่ได้ กรุณาตรวจรายการ draft ก่อนลองใหม่")); }
    finally { if (currentLocation.current === requestedLocation) setBusy(false); }
  }

  async function manage(action: "publish" | "hide", target: Release) {
    if (!locationId || busy) return;
    if (action === "publish" && verification[target.id]?.ready !== true) return;
    const requestedLocation = locationId;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/admin/kiosk-desktop-releases", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, releaseId: target.id, locationId: requestedLocation, confirmed: true }),
      });
      const result = await readKioskAdminResponse(response);
      if (currentLocation.current !== requestedLocation) return;
      if (result.kind === "http") throw new InstallDisplayError(result.body?.code === "SIGNER_NOT_APPROVED"
        ? (en ? "The installer signer is not approved by the platform. Ask IT to verify the certificate and configure the approved thumbprint."
          : "ผู้ลงนามไฟล์ติดตั้งยังไม่ได้รับอนุมัติจากแพลตฟอร์ม ให้ IT ตรวจใบรับรองและตั้งค่าลายนิ้วมือที่อนุมัติ")
        : result.status === 401 || result.status === 403 || result.status === 404 || result.status === 429
          ? installReadError(result.status, en, true)
          : (en ? "Release change rejected. Check the signature, branch and stored file."
            : "เปลี่ยนสถานะ release ไม่สำเร็จ กรุณาตรวจลายเซ็น สาขา และไฟล์"));
      if (result.kind === "invalid" || !result.body.release || typeof result.body.release !== "object"
        || typeof (result.body.release as Release).id !== "string") throw new InstallDisplayError(en
        ? "Release change result is uncertain. Refresh its status before trying again."
        : "ยังไม่ทราบผลการเปลี่ยน release กรุณารีเฟรชสถานะก่อนลองใหม่");
      await refresh();
    } catch (cause) { if (currentLocation.current === requestedLocation) setError(cause instanceof InstallDisplayError ? cause.message :
      (en ? "Could not confirm the release change. Refresh its status before trying again."
        : "ยืนยันผลการเปลี่ยน release ไม่ได้ กรุณารีเฟรชสถานะก่อนลองใหม่")); }
    finally { if (currentLocation.current === requestedLocation) setBusy(false); }
  }

  async function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    hashController.current?.abort();
    const selected = event.currentTarget.files?.[0] ?? null;
    event.currentTarget.value = "";
    setFile(null); setSha256(""); setHashProgress(0); setFileError(""); setHashing(false);
    setSelectedFileName(selected?.name ?? ""); setSelectedFileSize(selected?.size ?? 0);
    if (!selected) return;
    const parsed = parseWindowsKioskInstallerName(selected.name);
    if (!parsed) {
      setVersion("");
      setFileError(en ? "Choose a Windows x64 NSIS installer named BMS-Kiosk-Setup-<version>-x64.exe."
        : "เลือกไฟล์ NSIS Windows x64 ชื่อ BMS-Kiosk-Setup-<version>-x64.exe");
      return;
    }
    setVersion(parsed.version);
    const controller = new AbortController();
    hashController.current = controller;
    setHashing(true);
    try {
      const digest = await hashKioskInstaller(selected,
        (percent) => { if (!controller.signal.aborted) setHashProgress(percent); }, controller.signal);
      if (!controller.signal.aborted) { setSha256(digest); setFile(selected); }
    } catch {
      if (!controller.signal.aborted) setFileError(en
        ? "Could not hash this file. Check the file size and select it again."
        : "คำนวณ SHA-256 ไม่สำเร็จ ตรวจขนาดไฟล์แล้วเลือกใหม่");
    } finally { if (!controller.signal.aborted) setHashing(false); }
  }

  async function verifyRelease(target: Release) {
    if (busy || verifyingId) return;
    const requestedLocation = locationId;
    setVerifyingId(target.id); setError("");
    try {
      const response = await fetch(`/api/admin/kiosk-desktop-releases/${encodeURIComponent(target.id)}/verify`,
        { cache: "no-store" });
      const result = await readKioskAdminResponse(response);
      if (currentLocation.current !== requestedLocation) return;
      if (result.kind === "http") throw new InstallDisplayError(installReadError(result.status, en, true));
      if (result.kind === "invalid" || result.body.releaseId !== target.id
        || typeof result.body.ready !== "boolean" || typeof result.body.reason !== "string") {
        throw new InstallDisplayError(en ? "Installer verification response is invalid. Try again later."
          : "ข้อมูลผลตรวจไฟล์ติดตั้งไม่ถูกต้อง กรุณาลองใหม่ภายหลัง");
      }
      setVerification((current) => ({ ...current, [target.id]: result.body as Verification }));
    } catch (cause) { if (currentLocation.current === requestedLocation) setError(cause instanceof InstallDisplayError ? cause.message :
      (en ? "Could not verify the installer. Check your connection and try again."
        : "ตรวจไฟล์ติดตั้งไม่ได้ กรุณาตรวจอินเทอร์เน็ตแล้วลองใหม่")); }
    finally { if (currentLocation.current === requestedLocation) setVerifyingId(null); }
  }

  return <Card size="small" title={en ? "Install BMS Kiosk" : "ติดตั้ง BMS Kiosk"} loading={loading && !release}
    style={{ marginTop: 20 }}>
    <Typography.Paragraph>{en
      ? "BMS Kiosk is a separate customer screen, not Desktop POS. It does not take payment. Its maintenance PIN is separate from the cashier PIN."
      : "BMS Kiosk เป็นจอลูกค้าแยกจาก Desktop POS จอนี้ไม่รับเงิน และ PIN ดูแลจอแยกจาก PIN พนักงาน"}</Typography.Paragraph>
    <Typography.Paragraph>{en
      ? "1. Register the screen → 2. Set the maintenance PIN → 3. Download and install → 4. Enter the branch URL issued in Restaurant POS → 5. Test before customers use it."
      : "1. ลงทะเบียนเครื่อง → 2. ตั้ง PIN ดูแลจอ → 3. ดาวน์โหลดและติดตั้ง → 4. นำ URL ของสาขาจาก Restaurant POS ไปตั้งค่าที่เครื่อง → 5. ทดสอบก่อนให้ลูกค้าใช้"}</Typography.Paragraph>
    <Typography.Paragraph><a href="/admin/manual">{en ? "Installation guide and pilot requirements" : "คู่มือติดตั้งและข้อกำหนดเครื่อง pilot"}</a></Typography.Paragraph>
    {error && <Alert type="error" showIcon closable onClose={() => setError("")} message={error} style={{ marginBottom: 12 }} />}
    <Typography.Paragraph type="secondary">{en
      ? "Running the app for testing, building an installer and publishing a verified installer are separate steps. Only a release assigned to this branch can be downloaded here."
      : "การเปิดแอปทดสอบ การสร้างไฟล์ติดตั้ง และการเผยแพร่ไฟล์ที่ตรวจแล้วเป็นคนละขั้นตอน ดาวน์โหลดได้เฉพาะรุ่นที่เผยแพร่ให้สาขานี้"}</Typography.Paragraph>
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 290px), 1fr))", gap: 12 }}>
      <Card size="small" title={platformLabel.windows} style={{ minWidth: 0 }}>
        <Tag color={release ? "green" : "default"}>{release
          ? (en ? "Published for this branch" : "เผยแพร่ให้สาขานี้แล้ว")
          : loading ? (en ? "Checking branch release" : "กำลังตรวจรุ่นของสาขา")
            : error && !branchReleaseKnown ? (en ? "Availability unknown" : "ยังตรวจสถานะไม่ได้")
              : !locationId ? (en ? "Select a branch" : "เลือกสาขาก่อน")
                : (en ? "No installer for this branch" : "ยังไม่มีไฟล์ติดตั้งสำหรับสาขานี้")}</Tag>
        <Typography.Paragraph style={{ marginTop: 12, marginBottom: 6 }}>{en
          ? "Architecture: x64 · Package: NSIS .exe · Minimum: Windows 10 x64 (pilot)"
          : "สถาปัตยกรรม: x64 · แพ็กเกจ: NSIS .exe · ขั้นต่ำ: Windows 10 x64 (pilot)"}</Typography.Paragraph>
        <Typography.Paragraph type="secondary">{en
          ? "A build alone is not a release. Publishing requires a matching SHA-256, valid Authenticode signature and approved signer."
          : "สร้างไฟล์ได้ยังไม่เท่ากับเผยแพร่ ต้องตรวจ SHA-256, ลายเซ็น Authenticode และผู้ลงนามที่อนุมัติ"}</Typography.Paragraph>
        {!loading && (!error || branchReleaseKnown) && !release && <Alert type="info" showIcon closable message={locationId
          ? (en ? "No installer has been published for this branch. Contact the BMS release administrator."
            : "ยังไม่มีไฟล์ติดตั้งสำหรับสาขานี้ กรุณาติดต่อผู้ดูแลการเผยแพร่ BMS")
          : (en ? "Select a branch to check installer availability." : "เลือกสาขาเพื่อตรวจไฟล์ติดตั้ง")} />}
        {release && <Space direction="vertical" size="small" style={{ width: "100%", minWidth: 0 }}>
          <Space wrap><Tag>{release.channel}</Tag>
            <Typography.Text strong>{release.version}</Typography.Text>
            <Typography.Text type="secondary">{release.publishedAt && new Date(release.publishedAt).toLocaleDateString(en ? "en-US" : "th-TH")}</Typography.Text></Space>
          <Typography.Text style={{ overflowWrap: "anywhere" }}>{release.filename} · {(release.sizeBytes / 1024 / 1024).toFixed(1)} MB</Typography.Text>
          <Typography.Text>{en ? "Minimum OS" : "ระบบขั้นต่ำ"}: {release.minimumOs}</Typography.Text>
          <Typography.Text copyable={{ text: release.sha256 }}>SHA-256: {release.sha256}</Typography.Text>
          {release.releaseNotes && <Typography.Paragraph style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{release.releaseNotes}</Typography.Paragraph>}
          <Button type="primary" icon={<DownloadOutlined />} loading={busy} onClick={() => void download()}
            block style={{ whiteSpace: "normal", height: "auto", minHeight: 44, overflowWrap: "anywhere" }}>
            {en ? "Download BMS Kiosk for Windows x64" : "ดาวน์โหลด BMS Kiosk สำหรับ Windows x64"}</Button>
        </Space>}
      </Card>
      <Card size="small" title={platformLabel.mac} style={{ minWidth: 0 }}>
        <Tag>{en ? "Not open for installation" : "ยังไม่เปิดให้ติดตั้ง"}</Tag>
        <Typography.Paragraph style={{ marginTop: 12, marginBottom: 6 }}>{en
          ? "Architecture: Intel x64 / Apple Silicon arm64 · Package: DMG under local evaluation · Minimum macOS version: not confirmed"
          : "สถาปัตยกรรม: Intel x64 / Apple Silicon arm64 · แพ็กเกจ: DMG อยู่ระหว่างทดสอบ · รุ่น macOS ขั้นต่ำ: ยังไม่ยืนยัน"}</Typography.Paragraph>
        <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>{en
          ? "Local app tests do not qualify an installer. Signing, notarization, verification and installation tests are required before branch distribution."
          : "การเปิดแอปทดสอบยังไม่ผ่านเกณฑ์เผยแพร่ ต้องตรวจลายเซ็น notarization และการติดตั้งบนเครื่องจริงก่อน"}</Typography.Paragraph>
      </Card>
      <Card size="small" title={platformLabel.linux} style={{ minWidth: 0 }}>
        <Tag>{en ? "Not open for installation" : "ยังไม่เปิดให้ติดตั้ง"}</Tag>
        <Typography.Paragraph style={{ marginTop: 12, marginBottom: 6 }}>{en
          ? "Architecture under evaluation: x64 · Package format and minimum distribution: not defined"
          : "สถาปัตยกรรมที่พิจารณา: x64 · รูปแบบแพ็กเกจและดิสโทรขั้นต่ำ: ยังไม่กำหนด"}</Typography.Paragraph>
        <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>{en
          ? "No verified installer or branch release channel. Package integrity and publisher verification must be defined and tested first."
          : "ยังไม่มีไฟล์ติดตั้งที่ตรวจแล้วหรือช่องเผยแพร่ ต้องกำหนดและทดสอบการตรวจไฟล์กับผู้เผยแพร่ก่อน"}</Typography.Paragraph>
      </Card>
    </div>
    {canPublish && <Card type="inner" title={en ? "Platform release management" : "จัดการ release โดยผู้ดูแลแพลตฟอร์ม"}
      style={{ marginTop: 20 }}>
      <label htmlFor="kiosk-release-platform">{en ? "Choose operating system" : "เลือกระบบปฏิบัติการ"}</label>
      <Select id="kiosk-release-platform" value={selectedOs} onChange={(next) => {
        if (next !== "windows") { hashController.current?.abort(); setHashing(false); }
        setSelectedOs(next);
      }}
        style={{ display: "block", maxWidth: 320, marginTop: 8, marginBottom: 16 }} options={[
          { value: "windows", label: "Windows x64" }, { value: "macos", label: platformLabel.mac },
          { value: "linux", label: `${platformLabel.linux} x64` }]} />
      <Space wrap style={{ marginBottom: 12 }}>
        <Tag>{en ? "Machine installation: unverified" : "ติดตั้งบนเครื่อง: ยังไม่ยืนยัน"}</Tag>
        <Tag>{selectedOs === "windows"
          ? (en ? "Package: NSIS x64 build available" : "แพ็กเกจ: สร้าง NSIS x64 ได้")
          : selectedOs === "macos" ? (en ? "Package: local DMG trial" : "แพ็กเกจ: DMG ทดสอบในเครื่อง")
            : (en ? "Package: not defined" : "แพ็กเกจ: ยังไม่กำหนด")}</Tag>
        <Tag color={selectedOs === "windows" && Object.values(verification).some((entry) => entry.ready) ? "green" : "default"}>
          {selectedOs === "windows" && Object.values(verification).some((entry) => entry.ready)
            ? (en ? "Verification: one release passed" : "ตรวจไฟล์: มีรุ่นที่ตรวจผ่าน")
            : (en ? "Verification: not passed" : "ตรวจไฟล์: ยังไม่ผ่าน")}</Tag>
        <Tag color={selectedOs === "windows" && release ? "green" : "default"}>{selectedOs === "windows" && release
          ? (en ? "Branch release: published" : "เผยแพร่ให้สาขา: แล้ว")
          : (en ? "Branch release: not available" : "เผยแพร่ให้สาขา: ยังไม่มี")}</Tag>
      </Space>
      {selectedOs !== "windows" ? <Alert type="info" showIcon closable message={en
        ? "Upload and publishing are not open for this OS."
        : "ยังไม่เปิดอัปโหลดและเผยแพร่สำหรับระบบนี้"}
        description={selectedOs === "macos"
          ? (en ? "Intel x64 and Apple Silicon arm64 DMGs need tested packages, Developer ID signing, notarization and a server verifier. Minimum macOS version is not confirmed."
            : "DMG Intel x64 และ Apple Silicon arm64 ยังต้องทดสอบแพ็กเกจ ลงลายเซ็น Developer ID, notarization และสร้างตัวตรวจบน server รุ่น macOS ขั้นต่ำยังไม่ยืนยัน")
          : (en ? "Linux x64 still needs a package format, supported distribution, integrity and publisher verification."
            : "Linux x64 ยังต้องกำหนดรูปแบบแพ็กเกจ ดิสโทรที่รองรับ และวิธีตรวจความถูกต้องกับผู้เผยแพร่")} />
        : <>
          <Alert type="warning" showIcon closable style={{ marginBottom: 12 }} message={en
            ? "Windows x64 NSIS only. Unsigned or unverified files remain drafts; publishing checks stored bytes, Authenticode and the approved signer again."
            : "รับเฉพาะ NSIS Windows x64 ไฟล์ที่ยังไม่ผ่านคงเป็น draft ก่อนเผยแพร่ server ตรวจ bytes, Authenticode และผู้ลงนามซ้ำ"} />
          <Typography.Paragraph>{en
            ? "1. Choose file → 2. Review filename, version and SHA-256 → 3. Upload draft → 4. Verify stored file and signer → 5. Confirm branch publishing"
            : "1. เลือกไฟล์ → 2. ตรวจชื่อ เวอร์ชันและ SHA-256 → 3. อัปโหลด draft → 4. ตรวจไฟล์และผู้ลงนามบน server → 5. ยืนยันเผยแพร่ให้สาขา"}</Typography.Paragraph>
          <Space direction="vertical" style={{ width: "100%" }}>
            <label htmlFor="kiosk-release-file">{en ? "Windows x64 NSIS installer" : "ไฟล์ติดตั้ง NSIS สำหรับ Windows x64"}</label>
            <input id="kiosk-release-file" type="file" accept=".exe" onChange={(event) => void chooseFile(event)} style={{ maxWidth: "100%" }} />
            {selectedFileName && <Typography.Text style={{ overflowWrap: "anywhere" }}>
              {selectedFileName} · {(selectedFileSize / 1024 / 1024).toFixed(1)} {en ? "MB · x64" : "เมกะไบต์ · x64"}</Typography.Text>}
            {hashing && <Typography.Text role="status">{en ? "Calculating SHA-256" : "กำลังคำนวณ SHA-256"}: {hashProgress}%</Typography.Text>}
            {fileError && <Alert type="error" showIcon closable message={fileError} />}
            <label htmlFor="kiosk-release-version">{en ? "Version from filename (review before upload)" : "เวอร์ชันจากชื่อไฟล์ (ตรวจทานก่อนอัปโหลด)"}</label>
            <Input id="kiosk-release-version" value={version} maxLength={80} onChange={(event) => setVersion(event.target.value)} placeholder="0.1.0-pilot.2" />
            <label htmlFor="kiosk-release-sha">{en ? "SHA-256 calculated from the selected file" : "SHA-256 ที่คำนวณจากไฟล์ที่เลือก"}</label>
            <Input id="kiosk-release-sha" value={sha256} readOnly style={{ fontFamily: "monospace" }} />
            <label htmlFor="kiosk-release-min-os">{en ? "Minimum OS" : "ระบบปฏิบัติการขั้นต่ำ"}</label>
            <Input id="kiosk-release-min-os" value={minimumOs} maxLength={200} onChange={(event) => setMinimumOs(event.target.value)} />
            <label htmlFor="kiosk-release-channel">{en ? "Channel" : "ช่องทางเผยแพร่"}</label>
            <Select id="kiosk-release-channel" value={channel} onChange={setChannel} options={[
              { value: "pilot", label: "Pilot" }, { value: "stable", label: "Stable" }]} />
            <label htmlFor="kiosk-release-notes">{en ? "Release notes" : "รายละเอียดรุ่น"}</label>
            <Input.TextArea id="kiosk-release-notes" value={notes} maxLength={5000} rows={3}
              onChange={(event) => setNotes(event.target.value)} />
            <Button icon={<UploadOutlined />}
              disabled={!file || hashing || parseWindowsKioskInstallerName(file.name)?.version !== version.trim()
                || !/^[0-9a-f]{64}$/i.test(sha256) || busy}
              loading={busy} onClick={() => void upload()}>{en ? "Upload as draft" : "อัปโหลดเป็น draft"}</Button>
          </Space>
          {publisherReleases.map((item) => <Card key={item.id} size="small" style={{ marginTop: 12 }}
            title={`${item.version} · ${item.channel}`}>
            <Space wrap><Tag>{item.status}</Tag>
              <Tag color={item.signatureStatus === "VALID" ? "green" : "orange"}>
                {en ? "Stored signature" : "ลายเซ็นที่บันทึก"}: {item.signatureStatus}</Tag></Space>
            {verification[item.id] && <Typography.Paragraph role="status" style={{ marginTop: 8, overflowWrap: "anywhere" }}>
              {verificationMessage(verification[item.id], en)}<br />
              {en ? "Stored checksum" : "SHA-256 ไฟล์ที่เก็บ"}: {verification[item.id].integrity
                ? (en ? "OK" : "ตรง") : (en ? "FAIL" : "ไม่ตรง")} ·
              {en ? " Signer" : " ผู้ลงนาม"}: {verification[item.id].signerThumbprint ?? (en ? "unknown" : "ไม่ทราบ")}
            </Typography.Paragraph>}
            <Space wrap style={{ marginTop: 8 }}>
              {item.status !== "HIDDEN" && <Button loading={verifyingId === item.id} disabled={busy}
                onClick={() => void verifyRelease(item)}>{en ? "Verify stored file" : "ตรวจไฟล์ที่เก็บ"}</Button>}
              {item.status !== "HIDDEN" && <Popconfirm title={en ? "Publish this verified release for the selected branch?" : "เผยแพร่รุ่นที่ตรวจแล้วให้สาขาที่เลือก?"}
                onConfirm={() => void manage("publish", item)}><Button disabled={!verification[item.id]?.ready || busy || verifyingId !== null}>
                  {en ? "Publish to branch" : "เผยแพร่ให้สาขา"}</Button></Popconfirm>}
              {item.status !== "HIDDEN" && <Popconfirm title={en ? "Hide this release from every branch?" : "ซ่อนรุ่นนี้จากทุกสาขา?"}
                onConfirm={() => void manage("hide", item)}><Button danger disabled={busy}>
                  {en ? "Hide" : "ซ่อน"}</Button></Popconfirm>}
            </Space>
          </Card>)}
        </>}
    </Card>}
  </Card>;
}
