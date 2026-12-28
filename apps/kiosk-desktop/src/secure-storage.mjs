const LINUX_KEYRING_BACKENDS = new Set(["gnome_libsecret", "kwallet", "kwallet5", "kwallet6"]);

export function kioskSecureStorageReady(platform, encryptionAvailable, backend) {
  if (!encryptionAvailable) return false;
  // Electron can report encryption available while using its unprotected basic_text fallback.
  // Accept only identified OS keyrings on Linux, including after an Electron backend change.
  if (platform === "linux") return LINUX_KEYRING_BACKENDS.has(backend);
  return backend !== "basic_text";
}
