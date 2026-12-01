package com.jachoei.bms.kiosk

import org.junit.Assert.*
import org.junit.Test
import org.json.JSONObject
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

    @Test fun revokedPausedAndRateLimitedRemainDifferent() {
        val stub = Stub()
        val api = RestaurantKioskApi(stub)
        for ((reply, code) in listOf(
            HttpReply(410, "{}") to "REVOKED",
            HttpReply(409, """{"code":"KIOSK_PAUSED"}""") to "PAUSED",
            HttpReply(429, "{}") to "RATE_LIMITED",
            HttpReply(503, "{}") to "SERVER"
        )) {
            stub.reply = reply
            try { api.menu(url); fail("Expected $code") }
            catch (error: KioskApiError) { assertEquals(code, error.code) }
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
