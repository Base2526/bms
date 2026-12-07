const { contextBridge, ipcRenderer } = require("electron");

// This preload belongs only to the bundled, local controls window.
contextBridge.exposeInMainWorld("bmsKioskControls", Object.freeze({
  openSettings: () => ipcRenderer.invoke("kiosk:open-settings"),
}));
