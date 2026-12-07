package com.jachoei.bms.kiosk

import org.junit.Assert.*
import org.junit.Test
import org.json.JSONObject
import org.json.JSONArray
import java.net.SocketTimeoutException
import java.net.UnknownHostException

class RestaurantKioskApiTest {
    private val url = KioskUrl("https://fixture.invalid/kiosk/${"x".repeat(43)}",
        "https://fixture.invalid", "x".repeat(43))
    private class Stub(var reply: HttpReply = HttpReply(200, "{}")) : KioskTransport {
        var lastUrl = ""
        var lastMethod = ""
        var lastCredential: String? = "not-called"
        var lastBody: String? = null
        var failure: Exception? = null
        override fun request(url: String, method: String, credential: String?, body: String?): HttpReply {
            failure?.let { throw it }
            lastUrl = url; lastMethod = method; lastCredential = credential; lastBody = body
            return reply
        }
    }

    @Test fun menuReadsPublicServerFieldsWithoutDeviceCredential() {
        val stub = Stub(HttpReply(200, """{"storeName":"Fixture Restaurant","locationName":"Fixture Branch",
            "readiness":"READY","items":[{"sku":"FIX-1","name":"Fixture item","category":"Main",
            "price":89,"imageUrl":null,"sellable":true,"availability":"AVAILABLE",
            "availableSizes":[{"size":"STD","available":true}]}]}"""))
        val menu = RestaurantKioskApi(stub).menu(url)
        assertEquals("READY", menu.readiness)
        assertEquals("FIX-1", menu.items.single().sku)
        assertEquals("STD", menu.items.single().sizes.single().name)
        assertNull(stub.lastCredential)
        assertEquals("GET", stub.lastMethod)
        assertEquals("https://fixture.invalid/api/bms/restaurant-kiosk/${"x".repeat(43)}", stub.lastUrl)
    }

    @Test fun pausedAndEmptyMenuRemainDistinctStates() {
        val stub = Stub(HttpReply(200, """{"storeName":"Fixture","locationName":"Branch",
            "readiness":"PAUSED","items":[]}"""))
        val menu = RestaurantKioskApi(stub).menu(url)
        assertEquals("PAUSED", menu.readiness)
        assertTrue(menu.items.isEmpty())
    }

    @Test fun detailPreservesServerPriceAndModifierRules() {
        val stub = Stub(HttpReply(200, """{"sku":"FIX-1","productName":"Fixture item","size":"L",
            "packCode":null,"unitName":"piece","packPrice":120,
            "modifiers":[{"code":"HOT","name":"Hot","priceDelta":5,"groupCode":"SPICE",
            "groupName":"Spice","selectionType":"SINGLE","minSelect":1,"maxSelect":1,
            "defaultSelected":true}]}"""))
        val result = RestaurantKioskApi(stub).detail(url, "FIX-1", "L")
        assertEquals(120.0, result.price, 0.001)
        assertEquals(1, result.modifiers.single().minSelect)
        assertTrue(result.modifiers.single().defaultSelected)
        assertTrue(stub.lastBody!!.contains("\"action\":\"detail\""))
        assertNull(stub.lastCredential)
    }

    @Test fun submitAndStatusUseFrozenKeyAndPrivatePostBody() {
        val stub = Stub(HttpReply(201, """{"submissionId":"11111111-1111-4111-8111-111111111111",
            "status":"PENDING","replayed":false}"""))
        val api = RestaurantKioskApi(stub)
        val body = """{"action":"submit","serviceMode":"TAKEAWAY","idempotencyKey":"fixed-key-123",
            "items":[{"sku":"FIX-1","packQty":1}]}"""
        val result = api.submit(url, body)
        assertEquals("PENDING", result.status)
        assertEquals("POST", stub.lastMethod)
        assertEquals(JSONObject(body).getString("idempotencyKey"),
            JSONObject(stub.lastBody!!).getString("idempotencyKey"))
        assertEquals("FIX-1", JSONObject(stub.lastBody!!).getJSONArray("items")
            .getJSONObject(0).getString("sku"))
        stub.reply = HttpReply(200, """{"status":"ACCEPTED","serviceMode":"TAKEAWAY",
            "rejectionReason":null,"payment":{"state":"READY","amountDue":159,
            "methods":["CASH"],"lines":[{"name":"Fixture item","quantity":1,"amount":159}]}}""")
        val status = api.status(url, result.id, "fixed-key-123")
        assertEquals("READY", status.payment?.state)
        assertEquals(159.0, status.payment!!.amountDue!!, 0.001)
        assertEquals(listOf("CASH"), status.payment!!.methods)
        assertTrue(stub.lastBody!!.contains("fixed-key-123"))
        assertFalse(stub.lastUrl.contains("fixed-key-123"))
    }

    @Test fun nativeDeviceCredentialOnlyTravelsWithSubmission() {
        val credential = "bmsk_${"d".repeat(43)}"
        val stub = Stub(HttpReply(201, """{"submissionId":"11111111-1111-4111-8111-111111111111",
            "status":"PENDING","replayed":false}"""))
        val api = RestaurantKioskApi(stub, credential)
        api.submit(url, """{"action":"submit","idempotencyKey":"fixed-key-123"}""")
        assertEquals(credential, stub.lastCredential)
        assertFalse(stub.lastBody!!.contains(credential))
        assertFalse(stub.lastUrl.contains(credential))
        stub.reply = HttpReply(200, """{"submissionId":"11111111-1111-4111-8111-111111111111",
            "status":"PENDING"}""")
        api.status(url, "11111111-1111-4111-8111-111111111111", "fixed-key-123")
        assertNull(stub.lastCredential)
    }

    @Test fun quoteUsesServerAmountAndRequiresMatchingVersionAndMode() {
        val fingerprint = "a".repeat(64)
        val stub = Stub(HttpReply(200, """{"version":1,"storeName":"Fixture","locationName":"Branch",
            "serviceMode":"TAKEAWAY","fingerprint":"$fingerprint","total":125,
            "lines":[{"productName":"Meal","size":"L","packQty":1,"lineAmount":125,
            "modifiers":[{"name":"Hot"}]}]}"""))
        val api = RestaurantKioskApi(stub)
        val items = JSONArray("""[{"sku":"MEAL","packQty":1}]""")
        val quote = api.quote(url, "TAKEAWAY", items)
        assertEquals(125.0, quote.total, 0.001)
        assertEquals(1, quote.version)
        assertEquals("Hot", quote.lines.single().modifiers.single())
        assertEquals(fingerprint, quote.fingerprint)
        assertEquals("quote", JSONObject(stub.lastBody!!).getString("action"))
        assertNull(stub.lastCredential)
        stub.reply = HttpReply(200, """{"version":2,"storeName":"Fixture","locationName":"Branch",
            "serviceMode":"TAKEAWAY","fingerprint":"$fingerprint","total":125,"lines":[]}""")
        try { api.quote(url, "TAKEAWAY", items); fail("Unexpected quote version") }
        catch (error: KioskApiError) { assertEquals("INVALID_RESPONSE", error.code) }
        stub.reply = HttpReply(200, """{"version":1,"storeName":"Fixture","locationName":"Branch",
            "serviceMode":"TAKEAWAY","fingerprint":"$fingerprint","total":126,
            "lines":[{"productName":"Meal","size":"L","packQty":1,"lineAmount":125,
            "modifiers":[]}]}""")
        try { api.quote(url, "TAKEAWAY", items); fail("Mismatched amount") }
        catch (error: KioskApiError) { assertEquals("INVALID_RESPONSE", error.code) }
        stub.reply = HttpReply(409, """{"code":"QUOTE_CHANGED"}""")
        try { api.submit(url, """{"action":"submit"}"""); fail("Changed quote must be definite") }
        catch (error: KioskApiError) { assertEquals("QUOTE_CHANGED", error.code) }
    }

    @Test fun revokedPausedAndRateLimitedRemainDifferent() {
        val stub = Stub()
        val api = RestaurantKioskApi(stub)
        for ((reply, code) in listOf(
            HttpReply(410, """{"code":"KIOSK_UNAVAILABLE"}""") to "REVOKED",
            HttpReply(409, """{"code":"KIOSK_PAUSED"}""") to "PAUSED",
            HttpReply(429, "{}") to "RATE_LIMITED",
            HttpReply(503, "{}") to "SERVER"
        )) {
            stub.reply = reply
            try { api.menu(url); fail("Expected $code") }
            catch (error: KioskApiError) { assertEquals(code, error.code) }
        }
        stub.reply = HttpReply(410, "<html>proxy</html>", "text/html")
        try { api.menu(url); fail("Unverified 410 cannot prove URL rotation") }
        catch (error: KioskApiError) { assertEquals("INVALID_RESPONSE", error.code) }
        stub.reply = HttpReply(409, "{}")
        try { api.submit(url, """{"action":"submit"}"""); fail("Unknown 409 may have saved the key") }
        catch (error: KioskApiError) { assertEquals("INVALID_RESPONSE", error.code) }
    }

    @Test fun publicApiSeparatesHttpTimeoutAndProtocolFailureFromNetworkLoss() {
        val stub = Stub(HttpReply(408, "{}"))
        val api = RestaurantKioskApi(stub)
        try { api.menu(url); fail("HTTP timeout must stay transient") }
        catch (error: KioskApiError) { assertEquals("TIMEOUT", error.code) }
        stub.reply = HttpReply(200, """{"storeName":"Shop","locationName":"Branch",
            "readiness":"READY","items":[]}""", "text/html")
        try { api.menu(url); fail("HTML response must not become a valid menu") }
        catch (error: KioskApiError) { assertEquals("INVALID_RESPONSE", error.code) }
        stub.failure = KioskResponseTooLargeException()
        try { api.menu(url); fail("Oversized response is a protocol failure") }
        catch (error: KioskApiError) { assertEquals("INVALID_RESPONSE", error.code) }
        stub.failure = null
        for ((reply, expected) in listOf(HttpReply(401, "{}") to "AUTHENTICATION",
            HttpReply(403, "{}") to "PERMISSION", HttpReply(404, "{}") to "INVALID_RESPONSE")) {
            stub.reply = reply
            try { api.submit(url, """{"action":"submit","idempotencyKey":"fixed-key-123"}""")
                fail("HTTP denial must not discard an uncertain proposal") }
            catch (error: KioskApiError) {
                assertEquals(expected, error.code)
                assertFalse(isDefiniteKioskSubmitRejection(error.code))
            }
        }
    }

    @Test fun idempotencyMismatchKeepsTheSavedAttempt() {
        // The proposal for this key exists on the server; the device must not drop its only link.
        val stub = Stub(HttpReply(409, """{"code":"IDEMPOTENCY_MISMATCH","error":"x"}"""))
        try { RestaurantKioskApi(stub).submit(url, """{"action":"submit","idempotencyKey":"fixed-key-123"}""")
            fail("Expected IDEMPOTENCY_MISMATCH") }
        catch (error: KioskApiError) {
            assertEquals("IDEMPOTENCY_MISMATCH", error.code)
            assertFalse(isDefiniteKioskSubmitRejection(error.code))
        }
    }

    @Test fun networkAndInvalidResponseFailClosed() {
        val stub = Stub()
        val api = RestaurantKioskApi(stub)
        for ((failure, code) in listOf(
            UnknownHostException() to "DNS_ERROR", SocketTimeoutException() to "TIMEOUT"
        )) {
            stub.failure = failure
            try { api.menu(url); fail("Expected $code") }
            catch (error: KioskApiError) { assertEquals(code, error.code) }
        }
        stub.failure = null
        stub.reply = HttpReply(200, """{"storeName":"Fixture","locationName":"Branch","readiness":"READY","items":[{"sku":"FIX"}]}""")
        try { api.menu(url); fail("Expected invalid response") }
        catch (error: KioskApiError) { assertEquals("INVALID_RESPONSE", error.code) }
    }

    @Test fun paymentIsShownPaidOnlyWhenPrivateStatusSaysPaid() {
        val stub = Stub(HttpReply(200, """{"status":"ACCEPTED","serviceMode":"TAKEAWAY",
            "payment":{"state":"COUNTER_ONLY"}}"""))
        val api = RestaurantKioskApi(stub)
        val id = "11111111-1111-4111-8111-111111111111"
        assertEquals("COUNTER_ONLY", api.status(url, id, "fixed-key-123").payment?.state)
        stub.reply = HttpReply(200, """{"status":"ACCEPTED","serviceMode":"TAKEAWAY",
            "payment":{"state":"PAID","pickupNumber":"F-007","pickupStatus":"READY"}}""")
        val paid = api.status(url, id, "fixed-key-123")
        assertEquals("PAID", paid.payment?.state)
        assertEquals("F-007", paid.payment?.pickupNumber)
        assertEquals("READY", paid.payment?.pickupStatus)
        stub.reply = HttpReply(200, """{"status":"ACCEPTED",
            "payment":{"state":"PAID","pickupNumber":"F-007","pickupStatus":"UNKNOWN"}}""")
        try { api.status(url, id, "fixed-key-123"); fail("Unknown pickup state must not render") }
        catch (error: KioskApiError) { assertEquals("INVALID_RESPONSE", error.code) }
        stub.reply = HttpReply(200, """{"status":"ACCEPTED",
            "payment":{"state":"PAID","pickupStatus":42}}""")
        try { api.status(url, id, "fixed-key-123"); fail("Malformed pickup state must not render") }
        catch (error: KioskApiError) { assertEquals("INVALID_RESPONSE", error.code) }
        stub.reply = HttpReply(200, """{"status":"ACCEPTED","payment":{"state":"UNKNOWN"}}""")
        try { api.status(url, id, "fixed-key-123"); fail("Unknown payment state must not render") }
        catch (error: KioskApiError) { assertEquals("INVALID_RESPONSE", error.code) }
    }
}
