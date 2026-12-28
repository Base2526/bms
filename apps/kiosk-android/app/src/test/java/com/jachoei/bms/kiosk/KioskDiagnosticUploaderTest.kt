package com.jachoei.bms.kiosk

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.net.SocketTimeoutException

class KioskDiagnosticUploaderTest {
    private val clock = Clock()
    private val elapsed = Clock(5_000)
    private val storage = MemoryStorage()
    private val journal = KioskDiagnosticJournal(storage, "0.1.0", clock)
    private val transport = FakeTransport()
    private var jitter = 1.0
    private val uploader = KioskDiagnosticUploader(journal, transport, elapsed) { jitter }
    private fun target(credential: String = "bmsk_test", origin: String = "https://shop.test") =
        KioskDiagnosticUploader.Target(origin, credential, journal.pairingId())
    /** Milliseconds until the next request really goes out, in steps of one second. */
    private fun waitForNextCall(limitMs: Long = 48L * 60 * MINUTE): Long {
        val calls = transport.calls.size
        val from = elapsed.at
        while (elapsed.at - from <= limitMs) {
            uploader.flush()
            if (transport.calls.size > calls) return elapsed.at - from
            elapsed.at += 1000
        }
        return -1
    }

    @Test fun sendsToTheAgreedRouteInBatchesOfFifty() {
        uploader.flush()
        journal.fill(120, clock)
        uploader.flush()
        assertEquals("no pairing named yet", 0, transport.calls.size)
        uploader.pointAt(target())
        uploader.flush()
        assertEquals(listOf(50, 50, 20), transport.calls.map { eventsOf(it.body).size })
        val call = transport.calls[0]
        assertEquals("https://shop.test/api/bms/kiosk-diagnostics/events", call.url)
        assertEquals("POST", call.method)
        assertEquals("bmsk_test", call.credential)
        assertEquals(0, journal.snapshot().pending)
        assertTrue(transport.calls.all { it.body.toByteArray().size < 256 * 1024 })
    }

    @Test fun fiftyResultsFitTheDefaultTransportLimit() {
        val longest = KioskDiagnosticContract.REASONS.maxBy { it.length }
        val worst = JSONObject().put("accepted", 0).put("duplicate", 0).put("rejected", 50)
            .put("results", JSONArray((0 until 50).map { JSONObject().put("index", it)
                .put("eventId", "00000000-0000-4000-8000-000000000000").put("status", "duplicate").put("reason", longest) }))
        assertTrue(worst.toString(2).length < 16_384)
    }

    @Test fun aBadAnswerKeepsEverythingAndBacksOff() {
        journal.fill(2, clock)
        uploader.pointAt(target())
        transport.answer = { HttpReply(200, "<html>captive portal</html>") }
        uploader.flush()
        assertEquals(2, journal.snapshot().pending)
        assertEquals("invalid_acknowledgement", uploader.lastFailure())
        uploader.flush()
        assertEquals(1, transport.calls.size)
    }

    @Test fun backoffDoublesFromThirtySecondsToFifteenMinutesAndResets() {
        journal.fill(1, clock)
        uploader.pointAt(target())
        transport.answer = { throw SocketTimeoutException("https://shop.test/secret") }
        uploader.flush()
        val waits = (1..8).map { waitForNextCall() / 1000 }
        assertEquals(listOf(30L, 60L, 120L, 240L, 480L, 900L, 900L, 900L), waits)
        assertEquals("network_or_timeout", uploader.lastFailure())
        transport.answer = { HttpReply(200, accepted(it)) }
        waitForNextCall()
        assertNull(uploader.lastFailure())
        journal.fill(1, clock)
        transport.answer = { HttpReply(503, "") }
        jitter = 0.0
        uploader.flush()
        assertEquals("jitter takes off at most a fifth", 24L, waitForNextCall() / 1000)
        assertEquals("server_error", uploader.lastFailure())
    }

    @Test fun retryAfterIsHonouredAndNonsenseIsIgnored() {
        journal.fill(1, clock)
        uploader.pointAt(target())
        transport.answer = { HttpReply(429, "", retryAfter = "3600") }
        uploader.flush()
        assertEquals(3600L, waitForNextCall() / 1000)
        for (odd in listOf("soon", "-5", "", null)) {
            uploader.pointAt(target())
            transport.answer = { HttpReply(429, "", retryAfter = odd) }
            uploader.flush()
            assertEquals(30L, waitForNextCall() / 1000)
        }
        uploader.pointAt(target())
        transport.answer = { HttpReply(429, "", retryAfter = "9223372036854775807") }
        uploader.flush()
        assertEquals("a day at most", 24L * 3600, waitForNextCall() / 1000)
    }

    @Test fun unauthorizedStopsUntilTheDeviceCheckWorksOrTheConfigChanges() {
        journal.fill(3, clock)
        uploader.pointAt(target())
        transport.answer = { HttpReply(401, "") }
        uploader.flush()
        assertEquals("token_rejected", uploader.lastFailure())
        assertEquals("no more calls", -1L, waitForNextCall(3 * 60 * MINUTE))
        assertEquals("events are kept", 3, journal.snapshot().pending)

        uploader.deviceVerified()
        assertEquals(0L, waitForNextCall())
        repeat(10) { uploader.deviceVerified(); uploader.flush() }
        assertEquals("a check that works cannot defeat the backoff", 2, transport.calls.size)

        uploader.pointAt(target("bmsk_new"))
        transport.answer = { HttpReply(200, accepted(it)) }
        uploader.flush()
        assertEquals("bmsk_new", transport.calls.last().credential)
        assertEquals(0, journal.snapshot().pending)
    }

    @Test fun anOldTargetSendsNothingOnceANewPairingStarted() {
        journal.fill(2, clock)
        uploader.pointAt(target("bmsk_old"))
        journal.startPairing()
        journal.record(KioskFaultSource.DEVICE, "KIOSK_DNS")
        uploader.flush()
        assertEquals(0, transport.calls.size)
        uploader.pointAt(target("bmsk_new"))
        uploader.flush()
        assertEquals(listOf("KIOSK_DNS"), codesOf(transport.calls.single().body))
    }

    @Test fun pairingChangedDuringAnUploadDoesNotDisturbTheNewTarget() {
        journal.fill(2, clock)
        uploader.pointAt(target("bmsk_old"))
        transport.answer = {
            journal.startPairing()
            uploader.pointAt(target("bmsk_new"))
            HttpReply(401, "")
        }
        uploader.flush()
        assertNull(uploader.lastFailure())
        journal.record(KioskFaultSource.DEVICE, "KIOSK_DNS")
        transport.answer = { HttpReply(200, accepted(it)) }
        uploader.flush()
        assertEquals("bmsk_new", transport.calls.last().credential)
        assertEquals(listOf("KIOSK_DNS"), codesOf(transport.calls.last().body))
    }

    @Test fun oneItemTheServerCannotTakeIsSetAsideAndTheRestGetThrough() {
        journal.fill(9, clock)
        val poison = journal.batch(journal.pairingId(), 50)!!.ids[4]
        uploader.pointAt(target())
        transport.answer = { if (it.contains(poison)) HttpReply(413, "") else HttpReply(200, accepted(it)) }
        repeat(20) { uploader.flush(); elapsed.at += 15 * MINUTE }
        val left = journal.snapshot()
        assertEquals(0, left.pending)
        assertEquals("payload_rejected", left.lines.single().reason)
    }

    @Test fun redirectsAndMissingRouteKeepEvents() {
        journal.fill(1, clock)
        for ((status, reason) in listOf(302 to "transport_failure", 404 to "transport_failure", 403 to "permission_denied")) {
            uploader.pointAt(target())
            transport.answer = { HttpReply(status, accepted(it)) }
            uploader.flush()
            assertEquals(reason, uploader.lastFailure())
            assertEquals(1, journal.snapshot().pending)
        }
    }
}
