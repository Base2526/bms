package com.bms.pos.shoptrust

/**
 * Pinned shop hosts for this process. JavaScript sets them from the paired device (Keychain)
 * before any request to the shop server, and replaces the whole set on every pairing change.
 */
object ShopTrustRegistry {
  @Volatile private var pins: Map<String, String> = emptyMap()
  private val listeners = mutableListOf<() -> Unit>()

  fun pinFor(host: String?): String? = host?.let { pins[it] }

  fun snapshot(): Map<String, String> = pins

  /** Replaces every pin. Rejects the whole set if one entry is not a private IPv4 host + pin. */
  @Synchronized
  fun replace(next: Map<String, String>) {
    require(next.size <= 4) { "Too many pinned hosts" }
    for ((host, pin) in next) {
      require(ShopTrustVerifier.isPrivateIpv4(host)) { "A shop CA can only be pinned for a private IPv4 address" }
      require(ShopTrustVerifier.isPin(pin)) { "Invalid shop CA pin" }
    }
    val changed = next != pins
    pins = next.toMap()
    if (changed) listeners.toList().forEach { it() }
  }

  @Synchronized
  fun onChange(listener: () -> Unit) {
    listeners += listener
  }
}
