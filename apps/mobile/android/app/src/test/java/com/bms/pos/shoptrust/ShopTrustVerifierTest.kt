package com.bms.pos.shoptrust

import java.io.File
import java.net.Socket
import java.security.cert.CertificateException
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.text.SimpleDateFormat
import java.util.Date
import java.util.TimeZone
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLEngine
import javax.net.ssl.X509ExtendedTrustManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Uses the public test certificates of apps/desktop/test/fixtures/lan-pin (same profile as
 * deploy/retail-local/linux-offline/lan.sh; private keys discarded). Time is fixed inside their
 * validity so the suite keeps passing after they expire.
 */
class ShopTrustVerifierTest {
  private val fixtures = File("../../../desktop/test/fixtures/lan-pin")
  private val pins = File(fixtures, "pins.txt").readLines().associate { line ->
    line.substringBefore(' ') to line.substringAfter(' ')
  }
  private val inside: Date = SimpleDateFormat("yyyy-MM-dd").apply { timeZone = TimeZone.getTimeZone("UTC") }.parse("2027-01-01")!!

  private fun cert(name: String): X509Certificate =
    File(fixtures, "$name.pem").inputStream().use {
      CertificateFactory.getInstance("X.509").generateCertificate(it) as X509Certificate
    }

  private val shopCa = cert("shop-ca")
  private val leaf = cert("leaf")
  private val otherCa = cert("other-ca")
  private val otherLeaf = cert("other-leaf")
  private val clientLeaf = cert("client-leaf")
  private val shopPin = pins.getValue("shop-ca")
  private val otherPin = pins.getValue("other-ca")

  @Test
  fun spkiPinMatchesOpenSsl() {
    assertEquals(shopPin, ShopTrustVerifier.spkiPin(shopCa))
    assertEquals(otherPin, ShopTrustVerifier.spkiPin(otherCa))
    assertTrue(ShopTrustVerifier.isPin(shopPin))
    assertFalse(ShopTrustVerifier.isPin("sha256/short"))
  }

  @Test
  fun acceptsOnlyTheShopChainForItsIpAndTime() {
    ShopTrustVerifier.verifyPinned(arrayOf(leaf, shopCa), "192.168.1.10", shopPin, inside)

    fun rejects(chain: Array<X509Certificate>, host: String = "192.168.1.10", pin: String = shopPin, at: Date = inside) =
      assertThrows(CertificateException::class.java) { ShopTrustVerifier.verifyPinned(chain, host, pin, at) }

    rejects(arrayOf(leaf, shopCa), pin = otherPin) // pin of another shop
    rejects(arrayOf(otherLeaf, otherCa)) // another shop's server
    rejects(arrayOf(otherLeaf, shopCa)) // leaf not signed by the pinned CA
    rejects(arrayOf(leaf)) // CA missing from the presented chain
    rejects(arrayOf(leaf, shopCa), host = "192.168.1.11") // certificate names another address
    rejects(arrayOf(clientLeaf, shopCa)) // no serverAuth
    rejects(arrayOf(shopCa, shopCa)) // a CA as the server certificate
    rejects(arrayOf(leaf, shopCa), at = Date(leaf.notAfter.time + 86_400_000L)) // expired leaf
    rejects(arrayOf(leaf, shopCa), at = Date(leaf.notBefore.time - 86_400_000L)) // not yet valid
    rejects(arrayOf(leaf, shopCa), host = "8.8.8.8") // pins never apply to public addresses
  }

  @Test
  fun registryAcceptsOnlyPrivateIpv4PinsAndReplacesAtomically() {
    ShopTrustRegistry.replace(mapOf("192.168.1.10" to shopPin))
    assertEquals(shopPin, ShopTrustRegistry.pinFor("192.168.1.10"))
    assertThrows(IllegalArgumentException::class.java) {
      ShopTrustRegistry.replace(mapOf("192.168.1.20" to shopPin, "shop.example.com" to otherPin))
    }
    assertEquals(mapOf("192.168.1.10" to shopPin), ShopTrustRegistry.snapshot())
    assertThrows(IllegalArgumentException::class.java) { ShopTrustRegistry.replace(mapOf("10.0.0.5" to "sha256/x")) }
    ShopTrustRegistry.replace(emptyMap())
    assertEquals(null, ShopTrustRegistry.pinFor("192.168.1.10"))
    assertTrue(ShopTrustVerifier.isPrivateIpv4("172.31.0.1"))
    assertFalse(ShopTrustVerifier.isPrivateIpv4("172.32.0.1"))
    assertFalse(ShopTrustVerifier.isPrivateIpv4("127.0.0.1"))
  }

  @Test
  fun unpinnedHostsKeepTheSystemVerdictAndPinnedHostsNeverReachIt() {
    var systemCalls = 0
    val system = object : X509ExtendedTrustManager() {
      override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String, socket: Socket?) { systemCalls++ }
      override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String, engine: SSLEngine?) { systemCalls++ }
      override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String) { systemCalls++ }
      override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String, socket: Socket?) {}
      override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String, engine: SSLEngine?) {}
      override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String) {}
      override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
    }
    val manager = ShopTrustManager(system) { host -> if (host == "192.168.1.10") shopPin else null }
    manager.checkServerTrusted(arrayOf(otherLeaf, otherCa), "ECDHE_ECDSA", null as SSLEngine?)
    assertEquals(1, systemCalls)
    // A pinned host is never handed to the system trust store, even when the system would accept.
    val pinnedEngine = SSLContext.getDefault().createSSLEngine("192.168.1.10", 443)
    assertThrows(CertificateException::class.java) {
      manager.checkServerTrusted(arrayOf(otherLeaf, otherCa), "ECDHE_ECDSA", pinnedEngine)
    }
    assertEquals(1, systemCalls)
    assertThrows(CertificateException::class.java) {
      manager.checkClientTrusted(arrayOf(leaf, shopCa), "ECDHE_ECDSA", pinnedEngine)
    }
  }
}
