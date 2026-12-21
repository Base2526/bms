package com.bms.pos.shoptrust

import android.content.Context
import com.facebook.react.modules.network.OkHttpClientProvider
import java.security.KeyStore
import java.util.Collections
import java.util.WeakHashMap
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509ExtendedTrustManager
import okhttp3.OkHttpClient

/**
 * Routes React Native's fetch/XHR (NetworkingModule) and WebSocket (WebSocketModule) through
 * one TLS context whose trust manager knows the pinned shop hosts. Install before React Native
 * creates its first client.
 */
object ShopTrustNetwork {
  private var installed = false
  private lateinit var sslContext: SSLContext
  private val clients: MutableSet<OkHttpClient> = Collections.synchronizedSet(Collections.newSetFromMap(WeakHashMap()))

  @Synchronized
  fun install(context: Context) {
    if (installed) return
    val factory = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
    factory.init(null as KeyStore?)
    val system = factory.trustManagers.filterIsInstance<X509ExtendedTrustManager>().single()
    val trustManager = ShopTrustManager(system)
    sslContext = SSLContext.getInstance("TLS").apply { init(null, arrayOf(trustManager), null) }
    val appContext = context.applicationContext
    OkHttpClientProvider.setOkHttpClientFactory {
      OkHttpClientProvider.createClientBuilder(appContext)
        .sslSocketFactory(sslContext.socketFactory, trustManager)
        .build()
        .also { clients += it }
    }
    // A pooled connection or a resumable TLS session was verified under the previous pins.
    ShopTrustRegistry.onChange {
      synchronized(clients) { clients.toList() }.forEach { it.connectionPool.evictAll() }
      val sessions = sslContext.clientSessionContext
      sessions.ids.toList().forEach { id -> sessions.getSession(id)?.invalidate() }
    }
    installed = true
  }
}
