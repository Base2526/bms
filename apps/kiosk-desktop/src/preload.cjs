const { contextBridge, ipcRenderer } = require("electron");

// Loaded only by the bundled file:// staff shell. The remote customer page has no preload.
contextBridge.exposeInMainWorld("bmsKiosk", Object.freeze({
  getState: () => ipcRenderer.invoke("kiosk:get-state"),
  onStateChanged: (callback) => ipcRenderer.on("kiosk:state-changed", () => callback()),
  validate: (input) => ipcRenderer.invoke("kiosk:validate", input),
  activate: () => ipcRenderer.invoke("kiosk:activate"),
  verifyPin: (pin) => ipcRenderer.invoke("kiosk:verify-pin", pin),
  cancelMaintenance: () => ipcRenderer.invoke("kiosk:cancel"),
  openMaintenance: () => ipcRenderer.invoke("kiosk:maintenance"),
  confirmLeave: () => ipcRenderer.invoke("kiosk:confirm-leave"),
  openDeviceSettings: () => ipcRenderer.invoke("kiosk:open-device-settings"),
  returnCustomer: () => ipcRenderer.invoke("kiosk:return-customer"),
  toggleWindowMode: () => ipcRenderer.invoke("kiosk:toggle-window-mode"),
  diagnosticsSummary: () => ipcRenderer.invoke("kiosk:diagnostics-summary"),
  exportDiagnostics: () => ipcRenderer.invoke("kiosk:export-diagnostics"),
  minimize: () => ipcRenderer.invoke("kiosk:minimize"),
  requestMinimize: () => ipcRenderer.invoke("kiosk:request-minimize"),
  cancelMinimize: () => ipcRenderer.invoke("kiosk:cancel-minimize"),
  retry: () => ipcRenderer.invoke("kiosk:retry"),
  reviewResume: (acknowledged, pin) => ipcRenderer.invoke("kiosk:review-resume", acknowledged, pin),
}));
