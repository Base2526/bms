package com.bms.pos.shoptrust

import java.security.MessageDigest
import java.security.cert.CertPathValidator
import java.security.cert.CertificateException
import java.security.cert.CertificateFactory
import java.security.cert.PKIXParameters
import java.security.cert.TrustAnchor
import java.security.cert.X509Certificate
import java.util.Date

/**
 * Trust decisions for a register paired with a shop server on the LAN
 * (docs/architecture/local-pos-server-lan.md, M2).
 *
 * The pairing QR carries the shop CA's SPKI SHA-256 pin. A pinned host is trusted only when the
 * presented chain contains that CA and PKIX validates the chain with that CA as the single
 * anchor. There is no fallback to the system trust store for a pinned host, and a pin can only
 * name a private IPv4 address, so a crafted QR cannot take over trust for a public domain.
 */
object ShopTrustVerifier {
  private const val SERVER_AUTH = "1.3.6.1.5.5.7.3.1"
  private const val SAN_IP_ADDRESS = 7
  private val PIN = Regex("^sha256/[A-Za-z0-9+/]{43}=$")
  private val IPV4 = Regex("^(25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)(\\.(25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)){3}$")
  private const val BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

  fun isPin(value: String): Boolean = PIN.matches(value)

  fun isPrivateIpv4(host: String): Boolean {
    if (!IPV4.matches(host)) return false
    val octets = host.split('.').map { it.toInt() }
    return octets[0] == 10 ||
      (octets[0] == 172 && octets[1] in 16..31) ||
      (octets[0] == 192 && octets[1] == 168)
  }

  /** `sha256/<base64 of SHA-256 over the DER SubjectPublicKeyInfo>`, as OpenSSL and the QR use. */
  fun spkiPin(certificate: X509Certificate): String =
    "sha256/" + base64(MessageDigest.getInstance("SHA-256").digest(certificate.publicKey.encoded))

  /**
   * Throws [CertificateException] unless [chain] is a server chain for [host] issued under the
   * pinned shop CA and valid at [now].
   */
  @Throws(CertificateException::class)
  fun verifyPinned(chain: Array<X509Certificate>, host: String, pin: String, now: Date = Date()) {
    if (!isPin(pin) || !isPrivateIpv4(host)) throw CertificateException("Invalid shop trust pin")
    if (chain.isEmpty() || chain.size > 6) throw CertificateException("Unexpected certificate chain")
    val leaf = chain[0]
    if (leaf.basicConstraints >= 0) throw CertificateException("Server certificate is a CA")
    val usages = leaf.extendedKeyUsage ?: throw CertificateException("Server certificate has no serverAuth")
    if (SERVER_AUTH !in usages) throw CertificateException("Server certificate has no serverAuth")
    val names = leaf.subjectAlternativeNames ?: emptyList()
    if (names.none { it.size >= 2 && it[0] == SAN_IP_ADDRESS && it[1] == host }) {
      throw CertificateException("Server certificate does not name $host")
    }
    val anchor =
      chain.drop(1).firstOrNull { it.basicConstraints >= 0 && spkiPin(it) == pin }
        ?: throw CertificateException("Shop CA does not match the paired server")
    val path = CertificateFactory.getInstance("X.509").generateCertPath(chain.takeWhile { it !== anchor })
    val parameters = PKIXParameters(setOf(TrustAnchor(anchor, null))).apply {
      isRevocationEnabled = false
      date = now
    }
    try {
      CertPathValidator.getInstance("PKIX").validate(path, parameters)
    } catch (error: Exception) {
      throw CertificateException("Shop server certificate is not valid", error)
    }
    anchor.checkValidity(now)
  }

  private fun base64(bytes: ByteArray): String {
    val out = StringBuilder((bytes.size + 2) / 3 * 4)
    var i = 0
    while (i < bytes.size) {
      val b0 = bytes[i].toInt() and 0xff
      val b1 = if (i + 1 < bytes.size) bytes[i + 1].toInt() and 0xff else 0
      val b2 = if (i + 2 < bytes.size) bytes[i + 2].toInt() and 0xff else 0
      out.append(BASE64[b0 shr 2])
      out.append(BASE64[((b0 and 0x03) shl 4) or (b1 shr 4)])
      out.append(if (i + 1 < bytes.size) BASE64[((b1 and 0x0f) shl 2) or (b2 shr 6)] else '=')
      out.append(if (i + 2 < bytes.size) BASE64[b2 and 0x3f] else '=')
      i += 3
    }
    return out.toString()
  }
}
