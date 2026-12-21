package com.bms.pos.shoptrust

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray

/** JavaScript side: apps/mobile/src/lib/shopTrust.ts. Pins are public key hashes, not secrets. */
class ShopTrustModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName(): String = NAME

  @ReactMethod
  fun setPinnedHosts(entries: ReadableArray, promise: Promise) {
    try {
      val next = linkedMapOf<String, String>()
      for (i in 0 until entries.size()) {
        val entry = entries.getMap(i) ?: throw IllegalArgumentException("Invalid pinned host")
        val host = entry.getString("host") ?: throw IllegalArgumentException("Invalid pinned host")
        val pin = entry.getString("pin") ?: throw IllegalArgumentException("Invalid shop CA pin")
        val previous = next[host]
        require(previous == null || previous == pin) { "Conflicting pins for one host" }
        next[host] = pin
      }
      ShopTrustRegistry.replace(next)
      promise.resolve(null)
    } catch (error: Exception) {
      promise.reject("SHOP_TRUST_INVALID", error.message, error)
    }
  }

  @ReactMethod
  fun getPinnedHosts(promise: Promise) {
    val out = Arguments.createArray()
    for ((host, pin) in ShopTrustRegistry.snapshot()) {
      out.pushMap(Arguments.createMap().apply { putString("host", host); putString("pin", pin) })
    }
    promise.resolve(out)
  }

  companion object {
    const val NAME = "BmsShopTrust"
  }
}
