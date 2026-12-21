package com.bms.pos

import android.app.Application
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost
import com.bms.pos.shoptrust.ShopTrustNetwork
import com.bms.pos.shoptrust.ShopTrustPackage

class MainApplication : Application(), ReactApplication {

  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
          // Pins the shop CA for a register paired with a LAN shop server (local-pos-server-lan.md M2).
          add(ShopTrustPackage())
        },
    )
  }

  override fun onCreate() {
    super.onCreate()
    // Before React Native builds its first OkHttp client for fetch or WebSocket.
    ShopTrustNetwork.install(this)
    loadReactNative(this)
  }
}
