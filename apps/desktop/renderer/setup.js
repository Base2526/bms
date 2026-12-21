const { posText } = window.bmsPosLocale;
window.initializePosLanguage();
const form = document.querySelector("#pairing-form");
const serverInput = document.querySelector("#server-url");
const pairingInput = document.querySelector("#pairing-input");
const status = document.querySelector("#status");
const statusMessage = document.querySelector("#status-message");
const statusClose = document.querySelector("#status-close");
const button = document.querySelector("#pair-button");
const buttonLabel = button.querySelector(".button-label");
const buttonProgress = button.querySelector(".button-progress");
const adminLinkRow = document.querySelector("#admin-link-row");
const adminLink = document.querySelector("#admin-link");
const adminLinkLabel = document.querySelector("#admin-link-label");
const adminLinkProgress = adminLink.querySelector(".button-progress");
const version = document.querySelector("#app-version");
const clientLabel = document.querySelector("#client-label");
const securityNote = document.querySelector("#security-note");
const diagnosticExportButton = document.querySelector("#export-diagnostics-button");
const diagnosticExportStatus = document.querySelector("#diagnostic-export-status");
const pinConfirm = document.querySelector("#pin-confirm");
const pinFingerprint = document.querySelector("#pin-confirm-fingerprint");
const pinAccept = document.querySelector("#pin-confirm-accept");
const pinReject = document.querySelector("#pin-confirm-reject");
// The shop-CA pin the main process offered for this exact server and code; only an explicit
// "matches" click sends it back. Editing either field discards it.
let pendingPin = null;

function clearPinConfirmation() {
  pendingPin = null;
  pinConfirm.hidden = true;
  pinFingerprint.textContent = "";
}
serverInput.addEventListener("input", clearPinConfirmation);
pairingInput.addEventListener("input", clearPinConfirmation);

diagnosticExportButton.addEventListener("click", async () => {
  diagnosticExportButton.disabled = true;
  try {
    const result = await window.bmsDesktop.exportDiagnostics();
    diagnosticExportStatus.textContent = result?.ok
      ? posText("ส่งออกข้อมูลตรวจสอบสำเร็จ")
      : result?.cancelled ? "" : result?.error || posText("ส่งออกข้อมูลตรวจสอบไม่สำเร็จ");
  } catch { diagnosticExportStatus.textContent = posText("ส่งออกข้อมูลตรวจสอบไม่สำเร็จ"); }
  diagnosticExportButton.disabled = false;
});

let storageBlocked = false;
let adminKind;

function setBusy(busy, action = "pair") {
  pinAccept.disabled = busy;
  pinReject.disabled = busy;
  button.disabled = busy || storageBlocked;
  adminLink.disabled = busy;
  serverInput.disabled = busy;
  pairingInput.disabled = busy;
  buttonLabel.hidden = busy && action === "pair";
  buttonProgress.hidden = !(busy && action === "pair");
  adminLinkLabel.hidden = busy && action === "admin";
  adminLinkProgress.hidden = !(busy && action === "admin");
}

function showError(message) {
  statusMessage.textContent = message;
  status.className = "status error";
  status.hidden = false;
}

statusClose.addEventListener("click", () => {
  status.hidden = true;
});

async function submitPairing(confirmedCaPin = "") {
  status.hidden = true;
  setBusy(true, "pair");
  try {
    const result = await window.bmsDesktop.pair({
      serverUrl: serverInput.value,
      pairingInput: pairingInput.value,
      confirmedCaPin,
    });
    clearPinConfirmation();
    if (result?.ok) return;
    if (typeof result?.confirmCaPin === "string" && typeof result.fingerprint === "string") {
      pendingPin = { pin: result.confirmCaPin, server: serverInput.value, input: pairingInput.value };
      pinFingerprint.textContent = result.fingerprint;
      pinConfirm.hidden = false;
    }
    showError(result?.error || posText("เชื่อมต่อไม่สำเร็จ"));
  } catch {
    clearPinConfirmation();
    showError(posText("แอปไม่สามารถตรวจสอบการจับคู่ได้ กรุณาปิดแล้วเปิดใหม่"));
  } finally {
    setBusy(false);
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  void submitPairing();
});

pinAccept.addEventListener("click", () => {
  const confirmed = pendingPin;
  if (!confirmed || confirmed.server !== serverInput.value || confirmed.input !== pairingInput.value) {
    clearPinConfirmation();
    return;
  }
  void submitPairing(confirmed.pin);
});

pinReject.addEventListener("click", () => {
  clearPinConfirmation();
  showError(posText("ยกเลิกแล้ว ไม่ได้เชื่อมต่อกับเซิร์ฟเวอร์นี้ ตรวจว่าเครื่องนี้อยู่ใน Wi-Fi ของร้านและที่อยู่เซิร์ฟเวอร์ถูกต้อง"));
});

const ADMIN_LINK_LABELS = {
  get local() {
    return posText("สร้างจากระบบหลังบ้านบนเครื่องนี้");
  },
  get cloud() {
    return posText("สร้างจากระบบหลังบ้าน BMS POS+");
  },
};

function showAdminLink(kind) {
  adminKind = kind === "local" ? "local" : "cloud";
  adminLinkLabel.textContent =
    ADMIN_LINK_LABELS[kind] ?? ADMIN_LINK_LABELS.cloud;
  adminLinkRow.hidden = false;
}

adminLink.addEventListener("click", async () => {
  status.hidden = true;
  setBusy(true, "admin");
  try {
    const result = await window.bmsDesktop.openSetupAdmin();
    if (result?.kind) showAdminLink(result.kind);
    if (!result?.ok)
      showError(result?.error || posText("เปิดระบบหลังบ้านไม่สำเร็จ"));
    else if (
      result.kind === "local" &&
      !serverInput.value.trim() &&
      !pairingInput.value.trim() &&
      result.serverUrl
    ) {
      serverInput.value = result.serverUrl;
    }
  } catch {
    showError(posText("แอปไม่สามารถเปิดระบบหลังบ้านได้ กรุณาปิดแล้วเปิดใหม่"));
  } finally {
    setBusy(false);
  }
});

// Label the link only once we know where it goes; a wrong label is worse than a short delay.
window.bmsDesktop
  .getSetupAdminTarget()
  .then((target) => showAdminLink(target?.kind))
  .catch(() => showAdminLink("cloud"));

function refreshAppInfo() {
  return window.bmsDesktop
    .getAppInfo()
    .then((info) => {
      if (info?.version) version.textContent = `v${info.version}`;
      if (info?.clientLabel) clientLabel.textContent = info.clientLabel;
      if (info?.securityNote) securityNote.textContent = info.securityNote;
      if (info?.secureStorageReady === false) {
        storageBlocked = true;
        button.disabled = true;
        showError(
          info.secureStorageError ||
            posText("ระบบปฏิบัติการไม่มีที่เก็บ Device Token ที่ปลอดภัย")
        );
      }
    })
    .catch(() => {
      showError(
        posText("อ่านข้อมูลแอปไม่สำเร็จ กรุณาปิดแล้วเปิด BMS POS+ ใหม่")
      );
    });
}
void refreshAppInfo();
window.addEventListener("pos-language-changed", () => {
  if (adminKind) showAdminLink(adminKind);
  void refreshAppInfo();
});
