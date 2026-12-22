package com.bms.pos.shoptrust

import java.net.Socket
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import javax.net.ssl.SSLEngine
import javax.net.ssl.SSLSocket
import javax.net.ssl.X509ExtendedTrustManager

/**
 * Pinned shop hosts are checked only against their shop CA; every other host keeps the
 * platform's own verdict (system CAs and the app's network security config).
 */
class ShopTrustManager(
  private val system: X509ExtendedTrustManager,
  private val pinFor: (String?) -> String? = ShopTrustRegistry::pinFor,
) : X509ExtendedTrustManager() {

  override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String, socket: Socket?) {
    val host = (socket as? SSLSocket)?.handshakeSession?.peerHost ?: socket?.inetAddress?.hostAddress
    val pin = pinFor(host)
    if (pin != null) ShopTrustVerifier.verifyPinned(chain, host!!, pin)
    else system.checkServerTrusted(chain, authType, socket)
  }

  override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String, engine: SSLEngine?) {
    val host = engine?.handshakeSession?.peerHost ?: engine?.peerHost
    val pin = pinFor(host)
    if (pin != null) ShopTrustVerifier.verifyPinned(chain, host!!, pin)
    else system.checkServerTrusted(chain, authType, engine)
  }

  /** Without a socket the host is unknown, so only the system verdict can apply. */
  override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String) {
    system.checkServerTrusted(chain, authType)
  }

  override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String, socket: Socket?) =
    throw CertificateException("Client certificates are not accepted")

  override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String, engine: SSLEngine?) =
    throw CertificateException("Client certificates are not accepted")

  override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String) =
    throw CertificateException("Client certificates are not accepted")

  override fun getAcceptedIssuers(): Array<X509Certificate> = system.acceptedIssuers
}
