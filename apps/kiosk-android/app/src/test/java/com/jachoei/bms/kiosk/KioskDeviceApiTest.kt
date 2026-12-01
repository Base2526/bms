package com.jachoei.bms.kiosk

import org.junit.Assert.*
import org.junit.Test
import java.io.IOException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import javax.net.ssl.SSLException

class KioskDeviceApiTest {
    private val token = "A".repeat(43)
    private val credential = "bmsk_${"B".repeat(43)}"
    private val version = "12345678-1234-4123-8123-123456789abc"
    private val url = KioskUrlPolicy.parse("https://bms.jachoei.com/kiosk/$token")!!
    private val retail = KioskUrlPolicy.parse("https://bms.jachoei.com/retail-kiosk/$token")!!

    private class FakeTransport(vararg replies: HttpReply) : KioskTransport {
        val queue = ArrayDeque(replies.toList())
        val calls = mutableListOf<List<String?>>()
        var fail = false
        override fun request(url: String, method: String, credential: String?, body: String?): HttpReply {
            calls.add(listOf(url, method, credential, body))
            if (fail) throw IOException("synthetic timeout")
            return queue.removeFirst()
        }
    }

    private fun error(code: String, action: () -> Unit) {
        try { action(); fail("expected $code") }
        catch (actual: KioskApiError) { assertEquals(code, actual.code) }
    }

    @Test fun statusBindAndPublicIdentityKeepNativeCredentialOutOfGuestRequest() {
        val fake = FakeTransport(
            HttpReply(200, """{"pinConfigured":true,"pinVersion":"$version","storeName":"Shop","locationName":"Branch"}"""),
            HttpReply(200, """{"storeName":"Shop","locationName":"Branch"}"""),
            HttpReply(200, """{"storeName":"Shop","locationName":"Branch"}"""))
        val api = KioskDeviceApi(fake)
        assertEquals(version, api.status(url, credential).pinVersion)
        assertEquals("Branch", api.bind(url, credential, version).locationName)
        assertEquals("Shop", api.publicIdentity(url).storeName)
        assertEquals(credential, fake.calls[0][2])
        assertEquals(credential, fake.calls[1][2])
        assertNull(fake.calls[2][2])
        assertEquals("${url.origin}/api/bms/restaurant-kiosk/$token?identity=1", fake.calls[2][0])
        assertTrue(fake.calls[1][3]!!.contains("\"action\":\"bind\""))
    }

    @Test fun failClosedForRevocationBindingAndMalformedServerData() {
        error("REVOKED") { KioskDeviceApi(FakeTransport(HttpReply(401, "{}"))).status(url, credential) }
        error("WRONG_BRANCH") { KioskDeviceApi(FakeTransport(HttpReply(409, """{"code":"WRONG_BRANCH"}""")))
            .bind(url, credential, version) }
        error("URL_UNAVAILABLE") { KioskDeviceApi(FakeTransport(HttpReply(410, """{"code":"URL_UNAVAILABLE"}""")))
            .bind(url, credential, version) }
        error("URL_UNAVAILABLE") { KioskDeviceApi(FakeTransport(HttpReply(410, """{"error":"Unavailable"}""")))
            .publicIdentity(url) }
        error("REDIRECT") { KioskDeviceApi(FakeTransport(HttpReply(302, ""))).status(url, credential) }
        error("INVALID_RESPONSE") { KioskDeviceApi(FakeTransport(HttpReply(200,
            """{"pinConfigured":true,"pinVersion":"$version","storeName":42,"locationName":"Branch"}""")))
            .status(url, credential) }
        error("INVALID_RESPONSE") { KioskDeviceApi(FakeTransport(HttpReply(200,
            """{"pinConfigured":true,"pinVersion":"not-a-uuid","storeName":"Shop","locationName":"Branch"}""")))
            .status(url, credential) }
    }

    @Test fun retailWorkflowUsesSeparateDeviceAndPublicEndpoints() {
        val fake = FakeTransport(
            HttpReply(200, """{"pinConfigured":true,"pinVersion":"$version","storeName":"Shop","locationName":"Branch"}"""),
            HttpReply(200, """{"storeName":"Shop","locationName":"Branch"}"""),
            HttpReply(200, """{"storeName":"Shop","locationName":"Branch"}"""))
        val api = KioskDeviceApi(fake)
        api.status(retail, credential)
        api.bind(retail, credential, version)
        api.publicIdentity(retail)
        assertEquals("${retail.origin}/api/bms/retail-kiosk-device", fake.calls[0][0])
        assertEquals("${retail.origin}/api/bms/retail-kiosk-device", fake.calls[1][0])
        assertEquals("${retail.origin}/api/bms/retail-kiosk/$token?identity=1", fake.calls[2][0])
        assertNull(fake.calls[2][2])
    }

    @Test fun distinguishesRateLimitRedisOutageNetworkAndPinLock() {
        error("RATE_LIMITED") { KioskDeviceApi(FakeTransport(HttpReply(429, "{}"))).status(url, credential) }
        error("REDIS_UNAVAILABLE") { KioskDeviceApi(FakeTransport(HttpReply(503,
            """{"code":"RATE_LIMIT_UNAVAILABLE"}"""))).status(url, credential) }
        error("LOCKED") { KioskDeviceApi(FakeTransport(HttpReply(423,
            """{"status":"LOCKED"}"""))).verifyPin(url, credential, "123456") }
        val offline = FakeTransport().apply { fail = true }
        error("NETWORK") { KioskDeviceApi(offline).status(url, credential) }
        val timeout = object : KioskTransport {
            override fun request(url: String, method: String, credential: String?, body: String?): HttpReply =
                throw SocketTimeoutException("synthetic timeout")
        }
        error("TIMEOUT") { KioskDeviceApi(timeout).status(url, credential) }
        val dns = object : KioskTransport {
            override fun request(url: String, method: String, credential: String?, body: String?): HttpReply =
                throw UnknownHostException("synthetic unavailable host")
        }
        error("DNS_ERROR") { KioskDeviceApi(dns).status(url, credential) }
        val tls = object : KioskTransport {
            override fun request(url: String, method: String, credential: String?, body: String?): HttpReply =
                throw SSLException("synthetic certificate failure")
        }
        error("TLS_ERROR") { KioskDeviceApi(tls).status(url, credential) }
    }

    @Test fun nativeTransportCannotSendCredentialOverCleartext() {
        try {
            HttpsKioskTransport().request("http://127.0.0.1:9999/device", "GET", credential)
            fail("cleartext must be rejected before connecting")
        } catch (_: IOException) { /* expected */ }
    }
}
