const copy = {
  th: {
    staffOnly:"ตั้งค่าโดยพนักงาน",start:"เริ่มใช้งานจอ",connectTitle:"เชื่อมจอนี้กับสาขาของคุณ",
    connectDescription:"ออก URL จากแผง Kiosk ใน POS และรหัสเครื่องจากหลังบ้าน แล้วติดตั้งที่จอนี้",
    customerDevice:"เครื่องจอลูกค้า · แยกจาก Desktop POS",setupTitle:"ติดตั้ง URL ของสาขา",
    setupSubtitle:"ตรวจสาขาจากเซิร์ฟเวอร์ก่อนเปิดจอ",urlLabel:"URL จอสั่งอาหาร",
    credentialLabel:"รหัสจับคู่เครื่อง Kiosk",credentialHint:"ใช้รหัสที่แสดงครั้งเดียวในหลังบ้าน เว้นว่างได้เมื่อเปลี่ยน URL บนเครื่องเดิม",
    setupWindowMode:"ใช้แบบหน้าต่างพนักงานบน Mac",setupWindowModeWarning:"จำค่าบนเครื่อง ปุ่มสีเหลืองย่อได้ทันที แต่เข้าถึง Desktop ได้ ใช้เมื่อพนักงานดูแลจอเท่านั้น",
    verifyBranch:"ตรวจ URL และสาขา",
    openCustomer:"ตรวจสอบและเปิดจอลูกค้า",noPosAccess:"เครื่องนี้ไม่มี PIN พนักงาน สิทธิ์ POS หรือระบบรับเงิน",
    customerOnly:"เครื่องนี้ใช้แสดงหน้าสั่งอาหารเท่านั้น",pinTitle:"PIN ผู้ดูแลจอ",
    pinDescription:"กรอก PIN ดูแลเครื่องเพื่อเปลี่ยน URL หรือการตั้งค่า PIN นี้ใช้รับคำสั่งอาหารไม่ได้",
    pinLabel:"PIN ดูแลเครื่อง 6–8 หลัก",unlock:"ปลดล็อกการตั้งค่า",backToCustomer:"กลับจอลูกค้า",
    unavailable:"จอสั่งอาหารไม่พร้อมใช้งาน",retry:"ลองเชื่อมต่ออีกครั้ง",staffSettings:"ตั้งค่าโดยพนักงาน",
    checkPosBeforeRetry:"กรุณาให้พนักงานตรวจคำขอใน POS ก่อนเริ่มสั่งใหม่",
    reviewDescription:"หลังเปิดแอปใหม่หรือจอขัดข้อง ให้พนักงานตรวจคำขอค้างและล่าสุดใน POS สาขานี้ก่อน แล้วใช้ PIN ดูแลจอที่เซิร์ฟเวอร์ตรวจใหม่",
    reviewAcknowledgement:"ฉันตรวจคำขอใน POS ของสาขานี้แล้ว",
    reviewResume:"ตรวจ PIN และเปิดจอลูกค้า",
    reviewRequiredTitle:"รอพนักงานตรวจ POS",
    reviewRequiredDescription:"คำขอที่ส่งก่อนจอหยุดอาจสำเร็จแล้ว ห้ามส่งซ้ำด้วยรหัสใหม่",
    staffCanSearch:"พนักงานสามารถค้นคำขอด้วยรหัสใน POS",networkTitle:"เชื่อมต่อไม่ได้ในขณะนี้",
    networkDescription:"กรุณาติดต่อพนักงานเพื่อช่วยตรวจคำขอ ก่อนเริ่มสั่งใหม่",
    setupNetwork:"เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาตรวจเครือข่ายแล้วลองอีกครั้ง",
    revokedTitle:"เครื่องนี้ถูกปิดใช้งาน",revokedDescription:"กรุณาติดต่อพนักงานเพื่อตรวจเครื่องและ URL",
    bindingTitle:"URL ใช้ไม่ได้",bindingDescription:"URL อาจถูกหมุนหรือปิด กรุณาให้พนักงานติดตั้ง URL ใหม่",
    wrongBranchTitle:"URL เป็นของสาขาอื่น",wrongBranchDescription:"กรุณาให้พนักงานตรวจสาขาและติดตั้ง URL ของสาขานี้",
    pinChangedTitle:"PIN ดูแลจอถูกเปลี่ยน",pinChangedDescription:"กรุณาให้ผู้ดูแลจอกรอก PIN ใหม่ก่อนเปิดจอลูกค้า",
    noPinTitle:"ยังไม่ได้ตั้ง PIN ดูแลจอ",noPinDescription:"กรุณาให้ผู้จัดการตั้ง PIN ในหลังบ้านก่อนเปิดจอ",
    storageTitle:"อ่านข้อมูลเครื่องไม่ได้",storageDescription:"กรุณาให้ IT ตรวจบัญชีเครื่องและที่เก็บข้อมูลปลอดภัย",
    serverTitle:"บริการไม่พร้อมชั่วคราว",serverDescription:"กรุณาติดต่อพนักงานและลองอีกครั้งภายหลัง",
    protocolTitle:"ข้อมูลจาก BMS ไม่ถูกต้อง",protocolDescription:"กรุณาให้ IT ตรวจ URL และเวอร์ชันจอ ก่อนลองใหม่ อย่าเริ่มคำขอใหม่จนพนักงานตรวจ POS",
    timeoutTitle:"ตรวจสอบนานเกินไป",timeoutDescription:"กรุณาตรวจเครือข่าย ให้พนักงานตรวจคำขอใน POS แล้วลองใหม่",
    redisTitle:"ระบบจำกัดคำขอไม่พร้อม",redisDescription:"กรุณาติดต่อพนักงาน ระบบยังตรวจความถี่คำขอไม่ได้",
    rateTitle:"ส่งคำขอถี่เกินไป",rateDescription:"กรุณารอสักครู่แล้วลองใหม่ หรือให้พนักงานช่วยตรวจจอ",
    crashTitle:"หน้าจอสั่งอาหารหยุดทำงาน",crashDescription:"กรุณาติดต่อพนักงานเพื่อตรวจคำขอก่อนเปิดจอใหม่",
    pageTitle:"โหลดหน้าสั่งอาหารไม่ได้",pageDescription:"กรุณาให้พนักงานตรวจเครือข่ายและคำขอใน POS แล้วลองใหม่ การตั้งค่าเครื่องยังต้องใช้ PIN ดูแลจอ",
    invalidUrl:"URL ไม่ถูกต้องหรือไม่ได้รับอนุญาต",invalidCredential:"รหัสจับคู่เครื่องไม่ถูกต้อง",
    busy:"กำลังตรวจสอบ…",saved:"ตรวจพบสาขาแล้ว ตรวจชื่อร้าน/สาขาก่อนเปิดจอ",pinInvalid:"PIN ไม่ถูกต้อง",
    pinChanged:"PIN ถูกเปลี่ยนแล้ว กรุณาปลดล็อกใหม่",storageFailed:"บันทึกข้อมูลเครื่องไม่ได้ กรุณาติดต่อ IT",
    pinLocked:"ใส่ PIN ผิดหลายครั้ง เครื่องถูกล็อกชั่วคราว",pinNoPin:"ยังไม่ได้ตั้ง PIN ดูแลจอในหลังบ้าน",
    failed:"ตรวจสอบไม่สำเร็จ กรุณาติดต่อพนักงาน",pinNetwork:"ตรวจ PIN ไม่ได้ กรุณาตรวจเครือข่าย",
    pinTimeout:"ตรวจ PIN นานเกินไป กรุณาตรวจเครือข่าย",pinServer:"บริการตรวจ PIN ไม่พร้อม กรุณาติดต่อพนักงาน",
    pinProtocol:"ผลตรวจ PIN จาก BMS ไม่ถูกต้อง กรุณาให้ IT ตรวจ URL และเวอร์ชันจอ",
    pinRedis:"ระบบจำกัดการลอง PIN ไม่พร้อม กรุณาติดต่อพนักงาน",
    pinRate:"ลอง PIN ถี่เกินไป กรุณารอสักครู่",retryLater:"กรุณารอ 5 วินาทีก่อนลองใหม่",
    leaveTitle:"เปลี่ยน URL หรือตั้งค่าเครื่อง",leaveWarning:"หากมีรายการในตะกร้าบนจอนี้ การดำเนินการต่อจะล้างรายการนั้นและเริ่มหน้าลูกค้าใหม่ คำขอที่ส่งแล้วใน POS ไม่เปลี่ยน หลังกรอก PIN เลือก เปลี่ยน URL / ตั้งค่าเครื่อง",
    continueToPin:"กรอก PIN เพื่อเปลี่ยน URL / ตั้งค่า",staffMenuTitle:"เมนูดูแลเครื่อง",staffMenuDescription:"ปลดล็อกเฉพาะเครื่องนี้ด้วย PIN ดูแลจอ ไม่ใช่ PIN พนักงาน POS",
    windowMode:"เปิดเป็นหน้าต่าง (ปรับขนาดได้)",fullScreenMode:"กลับไปเต็มจอ",windowModeHint:"โหมดหน้าต่างเข้าถึง Desktop ได้ ใช้เมื่อพนักงานดูแลเครื่อง ปุ่มสีเหลืองย่อได้ทันทีและล้างตะกร้าบนจอนี้",modeSaveFailed:"บันทึกโหมดจอไม่ได้ กรุณาลองอีกครั้ง",minimizeApp:"ย่อแอปชั่วคราว",changeDeviceSettings:"เปลี่ยน URL / ตั้งค่าเครื่อง",minimizeTitle:"ย่อแอปบนเครื่องนี้?",
    minimizeWarning:"ตะกร้าลูกค้าบนจอนี้จะถูกล้าง แอปจะย่อลงเพื่อให้พนักงานใช้ Mac ได้ URL ของสาขาและจอเครื่องอื่นไม่เปลี่ยน คำขอที่ส่งแล้วไม่เปลี่ยน",
    confirmMinimize:"ยืนยันและย่อแอป",cancel:"ยกเลิก",checkingDevice:"กำลังตรวจเครื่องและ URL",checkingDescription:"กรุณารอสักครู่ก่อนเปิดจอลูกค้า",
    minimizeUnavailableTitle:"ย่อแอปไม่ได้",minimizeUnavailableDescription:"นโยบายของเครื่องอาจไม่อนุญาตให้ย่อ จอลูกค้าถูกปิดอย่างปลอดภัยแล้ว กรุณาให้พนักงานตรวจการตั้งค่าเครื่อง",
    exportDiagnostics:"บันทึกไฟล์เหตุขัดข้องของเครื่อง",exportSaved:"บันทึกไฟล์แล้ว ส่งให้ IT หรือฝ่ายช่วยเหลือได้ ไฟล์มีเฉพาะรหัสเหตุและเวลา",
    exportFailed:"บันทึกไฟล์ไม่ได้ กรุณาเลือกที่เก็บอื่นแล้วลองใหม่",diagnosticsPending:"เหตุขัดข้องรอส่ง",
    diagnosticsRejected:"เซิร์ฟเวอร์ไม่รับ",diagnosticsDropped:"ไม่ได้เก็บไว้",diagnosticsEarlier:"จากการจับคู่ก่อนหน้า (ไม่ส่ง)",
  },
  en: {
    staffOnly:"Staff setup",start:"Getting started",connectTitle:"Connect this screen to your branch",
    connectDescription:"Issue a kiosk URL in POS and a device credential in the back office, then provision this screen.",
    customerDevice:"Customer screen · separate from Desktop POS",setupTitle:"Install the branch URL",
    setupSubtitle:"Verify the branch with the server first",urlLabel:"Customer ordering URL",
    credentialLabel:"Kiosk device credential",credentialHint:"Use the one-time back-office credential. Leave blank when only changing this screen's URL.",
    setupWindowMode:"Use staff window mode on this Mac",setupWindowModeWarning:"Saved on this device. Yellow minimizes in one click, but the Mac desktop is accessible. Use only with staff supervision.",
    verifyBranch:"Verify URL and branch",
    openCustomer:"Verify and open customer screen",noPosAccess:"This screen has no cashier PIN, POS permissions or payment flow.",
    customerOnly:"This device displays customer ordering only",pinTitle:"Screen maintenance PIN",
    pinDescription:"Enter the maintenance PIN to change the URL or device settings. It cannot accept food orders.",
    pinLabel:"6–8 digit maintenance PIN",unlock:"Unlock settings",backToCustomer:"Return to customer screen",
    unavailable:"Ordering screen unavailable",retry:"Try connecting again",staffSettings:"Staff settings",
    checkPosBeforeRetry:"Ask staff to check the request in POS before ordering again.",
    reviewDescription:"After a fresh start or screen failure, staff must inspect recent and pending branch POS requests, then enter a fresh server-verified maintenance PIN.",
    reviewAcknowledgement:"I checked requests in this branch POS",
    reviewResume:"Verify PIN and open guest screen",
    reviewRequiredTitle:"Staff POS review required",
    reviewRequiredDescription:"A request sent before the screen stopped may already exist. Do not submit it with a new key.",
    staffCanSearch:"Staff can search by request code in POS",networkTitle:"Cannot connect right now",
    networkDescription:"Please ask staff to check your request before starting again.",
    setupNetwork:"Cannot connect to the server. Check the network and try again.",
    revokedTitle:"This screen is disabled",revokedDescription:"Ask staff to check the device and URL.",
    bindingTitle:"URL unavailable",bindingDescription:"The URL may have been rotated or disabled. Ask staff to install a new URL.",
    wrongBranchTitle:"URL belongs to another branch",wrongBranchDescription:"Ask staff to verify the branch and install this branch's URL.",
    pinChangedTitle:"Maintenance PIN changed",pinChangedDescription:"Ask the screen manager to enter the new PIN before reopening ordering.",
    noPinTitle:"Maintenance PIN not set",noPinDescription:"Ask a manager to set the PIN in the back office before opening this screen.",
    storageTitle:"Cannot read device settings",storageDescription:"Ask IT to check the OS account and secure storage.",
    serverTitle:"Service temporarily unavailable",serverDescription:"Please ask staff and try again later.",
    protocolTitle:"Invalid BMS response",protocolDescription:"Ask IT to check the URL and screen version before retrying. Staff should check POS before a new request.",
    timeoutTitle:"Verification timed out",timeoutDescription:"Check the network, ask staff to check the request in POS, then retry.",
    redisTitle:"Request limiting unavailable",redisDescription:"Ask staff for help. Request frequency cannot be checked right now.",
    rateTitle:"Too many requests",rateDescription:"Wait a moment and retry, or ask staff to check the screen.",
    crashTitle:"Ordering screen stopped",crashDescription:"Ask staff to check your request before reopening the screen.",
    pageTitle:"Cannot open ordering screen",pageDescription:"Ask staff to check the connection and any request in POS, then retry. Device settings still require the maintenance PIN.",
    invalidUrl:"Invalid or unapproved URL",invalidCredential:"Invalid device credential",busy:"Checking…",
    saved:"Branch verified. Confirm the shop and branch before opening.",pinInvalid:"Incorrect PIN",pinLocked:"Too many attempts. This screen is temporarily locked.",
    pinChanged:"Maintenance PIN changed. Unlock again.",storageFailed:"Could not save device settings. Ask IT.",
    pinNoPin:"No maintenance PIN has been set in the back office.",failed:"Could not verify. Please ask staff.",
    pinNetwork:"Cannot verify PIN. Check the network.",pinTimeout:"PIN verification timed out. Check the network.",
    pinServer:"PIN verification service unavailable. Ask staff for help.",
    pinProtocol:"Invalid PIN verification response. Ask IT to check the URL and screen version.",
    pinRedis:"PIN attempt limiting unavailable. Ask staff for help.",
    pinRate:"Too many PIN attempts. Wait a moment.",retryLater:"Please wait 5 seconds before retrying.",
    leaveTitle:"Change URL or device settings",leaveWarning:"Continuing clears any cart on this screen and starts a fresh customer session. Requests already sent to POS are unchanged. After entering the PIN, choose Change URL / device settings.",
    continueToPin:"Enter PIN to change URL / settings",staffMenuTitle:"Device menu",staffMenuDescription:"Unlocked for this device with the maintenance PIN, not a POS cashier PIN.",
    windowMode:"Open resizable window",fullScreenMode:"Return to full screen",windowModeHint:"Window mode allows Desktop access. Use it with staff present. The yellow button minimizes immediately and clears this screen's cart.",modeSaveFailed:"Could not save the display mode. Try again.",minimizeApp:"Minimize temporarily",changeDeviceSettings:"Change URL / device settings",minimizeTitle:"Minimize this app?",
    minimizeWarning:"The cart on this screen will be cleared. Staff can use the Mac. The branch URL, other screens and submitted requests stay unchanged.",
    confirmMinimize:"Confirm and minimize",cancel:"Cancel",checkingDevice:"Checking device and URL",checkingDescription:"Please wait before reopening the customer screen.",
    minimizeUnavailableTitle:"Cannot minimize the app",minimizeUnavailableDescription:"This device's policy may prevent minimizing. The customer screen was closed safely. Ask staff to check device settings.",
    exportDiagnostics:"Save this device's fault log",exportSaved:"File saved. Send it to IT or support. It contains fault codes and times only.",
    exportFailed:"Could not save the file. Choose another location and try again.",diagnosticsPending:"Faults waiting to send",
    diagnosticsRejected:"refused by server",diagnosticsDropped:"not kept",diagnosticsEarlier:"from an earlier pairing (not sent)",
  },
};

let language = "th";
let view = "recovery";
let reason = "NETWORK";
let canMaintain = false;
let reviewRequired = false;
let verifiedBranch = null;
let canResize = false;
let windowedMode = false;
let diagnostics = null;
const $ = (id) => document.getElementById(id);
const say = (key) => copy[language][key] || key;

function showStatus(id, text, success = false) {
  const element = $(id);
  element.hidden = !text;
  element.textContent = text;
  element.classList.toggle("success", success);
}

function setupError(code) {
  return say(code === "INVALID_URL" ? "invalidUrl" : code === "INVALID_CREDENTIAL" ? "invalidCredential"
    : code === "NO_PIN" ? "pinNoPin" : code === "PIN_CHANGED" ? "pinChanged"
      : code === "WRONG_BRANCH" ? "wrongBranchDescription"
        : code === "BINDING" || code === "URL_UNAVAILABLE" ? "bindingDescription"
          : code === "REVOKED" ? "revokedDescription" : code === "NETWORK" ? "setupNetwork"
            : code === "TIMEOUT" ? "timeoutDescription" : code === "SERVER" ? "serverDescription"
              : code === "REDIS_UNAVAILABLE" ? "redisDescription" : code === "RATE_LIMITED" ? "rateDescription"
              : code === "INVALID_RESPONSE" || code === "REDIRECT" ? "protocolDescription"
                : code === "STORAGE" ? "storageFailed" : "failed");
}

function render() {
  document.documentElement.lang = language;
  for (const element of document.querySelectorAll("[data-text]")) element.textContent = say(element.dataset.text);
  $("staff-window-mode").hidden = !canResize;
  $("staff-window-hint").hidden = !canResize;
  $("staff-minimize").hidden = windowedMode;
  $("setup-mode-option").hidden = !canResize;
  $("staff-window-mode").textContent = say(windowedMode ? "fullScreenMode" : "windowMode");
  for (const name of ["setup", "pin", "recovery", "leave", "staff", "minimizeConfirm", "resuming", "minimizeUnavailable"]) $(name).hidden = name !== view;
  $("verified-branch").textContent = verifiedBranch
    ? `${verifiedBranch.storeName} · ${verifiedBranch.locationName}` : "";
  $("staff-diagnostics").textContent = diagnostics ? [["Pending", diagnostics.pending],
    ["Rejected", diagnostics.rejected], ["Dropped", diagnostics.dropped],
    ...(diagnostics.earlier ? [["Earlier", diagnostics.earlier]] : [])]
    .map(([name, count]) => `${say(`diagnostics${name}`)} ${count}`).join(" · ") : "";
  const kind = reason === "REVOKED" ? "revoked"
    : reason === "REVIEW_REQUIRED" ? "reviewRequired"
    : reason === "BINDING" || reason === "URL_UNAVAILABLE" ? "binding"
      : reason === "WRONG_BRANCH" ? "wrongBranch" : reason === "PIN_CHANGED" ? "pinChanged"
        : reason === "NO_PIN" ? "noPin" : reason === "STORAGE" ? "storage"
    : reason === "SERVER" ? "server" : reason === "INVALID_RESPONSE" || reason === "REDIRECT" ? "protocol" : reason === "CRASH" ? "crash"
      : reason === "PAGE_UNAVAILABLE" ? "page"
            : reason === "TIMEOUT" ? "timeout" : reason === "REDIS_UNAVAILABLE" ? "redis"
              : reason === "RATE_LIMITED" ? "rate" : "network";
  $("recovery-title").textContent = say(`${kind}Title`);
  $("recovery-description").textContent = say(`${kind}Description`);
  $("retry").hidden = reviewRequired || ["revoked", "binding", "wrongBranch", "pinChanged", "noPin", "storage"].includes(kind);
  $("pos-review").hidden = !reviewRequired || view !== "recovery";
  $("open-maintenance").hidden = !canMaintain;
  if (view === "pin") $("maintenance-pin").focus();
  if (view === "setup") $("kiosk-url").focus();
}

async function refreshState() {
  const state = await window.bmsKiosk.getState();
  view = state.view;
  reason = state.reason || "NETWORK";
  canMaintain = Boolean(state.canMaintain);
  reviewRequired = Boolean(state.reviewRequired);
  verifiedBranch = state.branch || null;
  canResize = Boolean(state.canResize);
  windowedMode = Boolean(state.windowedMode);
  $("setup-window-mode").checked = windowedMode;
  if (state.maskedUrl) $("kiosk-url").placeholder = state.maskedUrl;
  diagnostics = null;
  render();
  if (view === "staff") void refreshDiagnostics();
}

// Fetched after the menu is drawn: the counts must not hold up the staff buttons.
async function refreshDiagnostics() {
  try {
    diagnostics = await window.bmsKiosk.diagnosticsSummary();
    if (view === "staff") render();
  } catch { /* the counts are optional */ }
}

for (const button of document.querySelectorAll("[data-toggle-language]")) button.addEventListener("click", () => {
  language = language === "th" ? "en" : "th"; render();
});

for (const input of [$("kiosk-url"), $("device-token"), $("setup-window-mode")]) input.addEventListener("input", () => {
  $("setup-open").hidden = true;
  showStatus("setup-status", "");
});

$("setup-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const url = $("kiosk-url").value.trim();
  const deviceToken = $("device-token").value.trim();
  $("setup-submit").disabled = true;
  showStatus("setup-status", say("busy"));
  try {
    const result = await window.bmsKiosk.validate({ url, deviceToken,
      displayMode: $("setup-window-mode").checked ? "STAFF_WINDOW" : "CUSTOMER_LOCKED" });
    if (!result.ok) throw new Error(result.code);
    $("device-token").value = "";
    $("kiosk-url").value = "";
    const paired = new URL(url);
    $("kiosk-url").placeholder = `${paired.origin}${paired.pathname.startsWith("/retail-kiosk/") ? "/retail-kiosk" : "/kiosk"}/••••`;
    showStatus("setup-status", `${say("saved")} · ${result.storeName} · ${result.locationName}`, true);
    $("setup-open").hidden = false;
  } catch (error) {
    showStatus("setup-status", setupError(error.message));
  } finally { $("setup-submit").disabled = false; }
});

$("setup-open").addEventListener("click", async () => {
  $("setup-open").disabled = true;
  showStatus("setup-status", say("busy"));
  try {
    const result = await window.bmsKiosk.activate();
    if (!result.ok) throw new Error(result.code);
    $("device-token").value = "";
    $("kiosk-url").value = "";
  } catch (error) {
    $("setup-open").hidden = true;
    showStatus("setup-status", setupError(error.message));
  } finally { $("setup-open").disabled = false; }
});

$("pin-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const pin = $("maintenance-pin").value;
  $("maintenance-pin").value = "";
  $("pin-submit").disabled = true;
  showStatus("pin-status", say("busy"));
  try {
    const result = await window.bmsKiosk.verifyPin(pin);
    if (!result.ok) throw new Error(result.code);
    showStatus("pin-status", "");
    await refreshState();
  } catch (error) {
    showStatus("pin-status", say(error.message === "LOCKED" ? "pinLocked"
      : error.message === "RATE_LIMITED" ? "pinRate"
      : error.message === "NO_PIN" ? "pinNoPin"
        : error.message === "REVOKED" ? "revokedDescription"
          : error.message === "NETWORK" ? "pinNetwork" : error.message === "TIMEOUT" ? "pinTimeout"
            : error.message === "REDIS_UNAVAILABLE" ? "pinRedis"
              : error.message === "SERVER" ? "pinServer"
                : error.message === "INVALID_RESPONSE" || error.message === "REDIRECT" ? "pinProtocol" : "pinInvalid"));
  } finally { $("pin-submit").disabled = false; }
});

$("pin-cancel").addEventListener("click", () => void window.bmsKiosk.cancelMaintenance());
$("leave-confirm").addEventListener("click", () => void window.bmsKiosk.confirmLeave());
$("leave-cancel").addEventListener("click", () => void window.bmsKiosk.cancelMaintenance());
$("staff-return").addEventListener("click", () => void window.bmsKiosk.returnCustomer());
$("staff-window-mode").addEventListener("click", async () => {
  $("staff-window-mode").disabled = true;
  showStatus("staff-mode-status", "");
  try {
    const result = await window.bmsKiosk.toggleWindowMode();
    if (!result?.ok) showStatus("staff-mode-status", say("modeSaveFailed"));
  } catch { showStatus("staff-mode-status", say("modeSaveFailed")); }
  finally { $("staff-window-mode").disabled = false; }
});
$("staff-settings").addEventListener("click", () => void window.bmsKiosk.openDeviceSettings());
$("staff-export").addEventListener("click", async () => {
  $("staff-export").disabled = true;
  showStatus("staff-export-status", "");
  try {
    const result = await window.bmsKiosk.exportDiagnostics();
    if (result?.ok) showStatus("staff-export-status", say("exportSaved"), true);
    else if (result?.code === "EXPORT_FAILED") showStatus("staff-export-status", say("exportFailed"));
  } catch { showStatus("staff-export-status", say("exportFailed")); }
  finally { $("staff-export").disabled = false; }
});
$("staff-minimize").addEventListener("click", () => void window.bmsKiosk.requestMinimize());
$("minimize-cancel").addEventListener("click", () => void window.bmsKiosk.cancelMinimize());
$("minimize-confirm").addEventListener("click", async () => {
  $("minimize-confirm").disabled = true;
  const result = await window.bmsKiosk.minimize();
  if (!result.ok) await refreshState();
});
$("minimize-retry").addEventListener("click", () => void window.bmsKiosk.retry());
$("retry").addEventListener("click", async () => {
  $("retry").disabled = true;
  showStatus("recovery-status", say("busy"));
  try {
    const result = await window.bmsKiosk.retry();
    if (result?.code === "RATE_LIMITED") showStatus("recovery-status", say("retryLater"));
  } catch { showStatus("recovery-status", say("networkDescription")); }
  finally { setTimeout(() => { $("retry").disabled = false; }, 5000); }
});
$("pos-review").addEventListener("submit", async (event) => {
  event.preventDefault();
  const acknowledged = $("pos-review-ack").checked;
  const pin = $("pos-review-pin").value;
  $("pos-review-pin").value = "";
  if (!acknowledged || !/^[0-9]{6,8}$/.test(pin)) {
    showStatus("recovery-status", say("reviewDescription")); return;
  }
  $("pos-review-submit").disabled = true;
  showStatus("recovery-status", say("busy"));
  try {
    const result = await window.bmsKiosk.reviewResume(acknowledged, pin);
    if (!result?.ok) showStatus("recovery-status", setupError(result?.code || "SERVER"));
    else { $("pos-review-ack").checked = false; showStatus("recovery-status", ""); }
  } catch { showStatus("recovery-status", say("networkDescription")); }
  finally { $("pos-review-submit").disabled = false; }
});
$("open-maintenance").addEventListener("click", () => void window.bmsKiosk.openMaintenance());
void refreshState().catch(() => { view = "recovery"; reason = "SERVER"; render(); });
window.bmsKiosk.onStateChanged(() => {
  $("maintenance-pin").value = "";
  $("device-token").value = "";
  // Every new stop needs a fresh POS check: never carry a ticked acknowledgement
  // (or a half-typed PIN) from an earlier review into the next one.
  $("pos-review-ack").checked = false;
  $("pos-review-pin").value = "";
  showStatus("recovery-status", "");
  $("setup-open").hidden = true;
  showStatus("setup-status", "");
  showStatus("pin-status", "");
  showStatus("staff-mode-status", "");
  showStatus("staff-export-status", "");
  void refreshState();
});
