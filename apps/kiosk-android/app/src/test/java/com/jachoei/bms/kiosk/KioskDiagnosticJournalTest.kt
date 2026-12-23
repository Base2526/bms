package com.jachoei.bms.kiosk

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.time.ZoneOffset

class KioskDiagnosticJournalTest {
    private val clock = Clock()
    private val storage = MemoryStorage()
    private fun open(from: MemoryStorage = storage) = KioskDiagnosticJournal(from, "0.1.0-pilot.11", clock)
    private fun KioskDiagnosticJournal.next(limit: Int = 50) = batch(pairingId(), limit)

    @Test fun contractLiteralsCoverEverySourceAndMapping() {
        assertTrue(KioskFaultSource.entries.all { it.action in KioskDiagnosticContract.ACTIONS })
        val api = listOf("NETWORK", "DNS_ERROR", "TIMEOUT", "TLS_ERROR", "SERVER", "REDIS_UNAVAILABLE",
            "RATE_LIMITED", "INVALID_RESPONSE", "REDIRECT", "BINDING", "URL_UNAVAILABLE", "WRONG_BRANCH",
            "PIN_CHANGED", "NO_PIN", "REVOKED", "LOCKED", "AUTHENTICATION", "PERMISSION")
        assertTrue(api.all { KioskDiagnosticContract.codeForApiError(it) in KioskDiagnosticContract.CODES })
        for (expected in listOf("INVALID_PIN", "PAUSED", "QUOTE_CHANGED", "REJECTED", "made up"))
            assertNull(KioskDiagnosticContract.codeForApiError(expected))
        assertEquals("KIOSK_PRINTER_NOT_READY", KioskDiagnosticContract.codeForPrinter(KioskPrinterState.PAPER_OUT))
        assertEquals("KIOSK_PRINTER_NOT_READY", KioskDiagnosticContract.codeForPrinter(KioskPrinterState.COVER_OPEN))
        assertEquals("KIOSK_PRINTER_TIMEOUT", KioskDiagnosticContract.codeForPrinter(KioskPrinterState.TIMEOUT))
        assertEquals("KIOSK_PRINTER_UNREACHABLE", KioskDiagnosticContract.codeForPrinter(KioskPrinterState.UNAVAILABLE))
        assertEquals("KIOSK_PRINT_UNKNOWN", KioskDiagnosticContract.codeForPrinter(KioskPrinterState.UNKNOWN_PRINT))
    }

    @Test fun uploadBodyHasOnlyTheAgreedShape() {
        val journal = open()
        journal.record(KioskFaultSource.PAGE, "KIOSK_PAGE_NETWORK", KioskFaultDetails(nativeCode = -6))
        journal.record(KioskFaultSource.DEVICE, "KIOSK_SERVER", KioskFaultDetails(httpStatus = 503, durationMs = 812))
        val (page, device) = eventsOf(journal.next()!!.body)
        assertEquals(setOf("eventId", "occurredAt", "action", "status", "correlationId", "context"), page.fields().keys)
        assertEquals("2025-12-23T00:00:00.000Z", page.getString("occurredAt"))
        assertEquals("kiosk.page", page.getString("action"))
        assertEquals("error", page.getString("status"))
        assertEquals(mapOf("errorCode" to "KIOSK_PAGE_NETWORK", "platform" to "android",
            "appVersion" to "0.1.0-pilot.11", "nativeCode" to -6), page.getJSONObject("context").fields())
        assertEquals(mapOf("errorCode" to "KIOSK_SERVER", "platform" to "android",
            "appVersion" to "0.1.0-pilot.11", "httpStatus" to 503, "durationMs" to 812),
            device.getJSONObject("context").fields())
        assertTrue(Regex("[0-9a-f-]{14}4[0-9a-f]{3}-[89ab].{16}").containsMatchIn(page.getString("eventId")))
    }

    @Test fun acceptedAndDuplicateAreDeletedAndRejectedStaysWithItsReason() {
        val journal = open()
        journal.fill(3, clock)
        val batch = journal.next()!!
        assertTrue(journal.acknowledge(batch, reply(batch.body,
            { listOf("accepted", "duplicate", "rejected")[it] }, "event_too_old")))
        assertNull(journal.next())
        val left = open().snapshot() // Reopened: the decision is on disk.
        assertEquals(0, left.pending)
        assertEquals(1, left.rejected)
        assertEquals("event_too_old", left.lines.single().reason)
        assertTrue(left.text(ZoneOffset.UTC).contains("KIOSK_PAGE_BLANK"))
    }

    @Test fun malformedOrPartialAcknowledgementDeletesNothing() {
        val journal = open()
        journal.fill(3, clock)
        val batch = journal.next()!!
        val good = JSONObject(accepted(batch.body))
        fun changed(edit: (JSONArray) -> Unit) =
            JSONObject(good.toString()).also { edit(it.getJSONArray("results")) }.toString()
        val bad = listOf("", "<html>login</html>", "[]", "{}", """{"accepted":3}""", """{"results":null}""",
            """{"results":[]}""",
            changed { it.remove(2) },
            changed { it.put(it.getJSONObject(0)) },
            changed { it.getJSONObject(1).put("eventId", "00000000-0000-4000-8000-000000000000") },
            changed { it.getJSONObject(1).put("index", 2) },
            changed { it.getJSONObject(1).put("index", "1") },
            changed { it.getJSONObject(1).put("index", 1.5) },
            changed { it.getJSONObject(2).put("status", "ok") },
            changed { it.getJSONObject(2).remove("status") },
            changed { it.put(1, JSONObject.NULL) },
            changed { val first = it.getJSONObject(0); it.put(0, it.getJSONObject(1)); it.put(1, first) })
        for (answer in bad) {
            assertFalse(answer, journal.acknowledge(batch, answer))
            assertEquals(answer, 3, journal.snapshot().pending)
        }
        assertEquals(3, open().snapshot().pending)
    }

    @Test fun capacityAndAgeLossesBecomeOneGapThatIsDeletedOnlyWhenAcknowledged() {
        val journal = open()
        journal.fill(KioskDiagnosticJournal.MAX_EVENTS + 7, clock)
        var seen = journal.snapshot()
        assertEquals(7, seen.dropped)
        assertEquals(KioskDiagnosticJournal.MAX_EVENTS + 1, seen.pending) // 500 events and one gap.

        val gap = eventsOf(journal.next()!!.body).first()
        assertEquals("kiosk.diagnostic_gap", gap.getString("action"))
        assertEquals("warning", gap.getString("status"))
        val context = gap.getJSONObject("context")
        assertEquals("KIOSK_DIAGNOSTIC_GAP", context.getString("errorCode"))
        assertEquals("local_capacity", context.getString("gapReason"))
        assertEquals(7, context.getInt("droppedCount"))
        assertEquals("2025-12-23T00:00:00.000Z", context.getString("gapFrom"))
        assertEquals("2025-12-23T01:00:00.000Z", context.getString("gapTo"))

        // One more loss after the gap was sent must not hide inside the already sent count.
        val sent = journal.next(1)!!
        journal.fill(1, clock)
        assertTrue(journal.acknowledge(sent, accepted(sent.body)))
        assertEquals(1, journal.snapshot().dropped)

        clock.at += KioskDiagnosticJournal.MAX_AGE_MS + DAY
        seen = open().snapshot()
        assertEquals(1 + KioskDiagnosticJournal.MAX_EVENTS, seen.dropped)
        assertTrue(seen.lines.any { it.reason == "local_retention" && it.count == KioskDiagnosticJournal.MAX_EVENTS })
        assertEquals(seen.lines.size, seen.pending)
    }

    @Test fun gapListIsBoundedWithoutLosingTheCount() {
        val journal = open()
        repeat(150) { // Each sent gap is frozen, so each loss opens another one.
            journal.recordCrash(null)
            journal.next(200)
        }
        val seen = journal.snapshot(500)
        assertTrue(seen.lines.size <= KioskDiagnosticJournal.MAX_GAPS)
        assertEquals(150, seen.dropped)
        assertTrue(seen.lines.any { it.reason == "gap_summary_rotated" })
    }

    @Test fun corruptFileStartsAgainWithAGap() {
        val broken = listOf("", "not json", "[]", """{"version":9,"events":[],"gaps":[]}""",
            """{"version":1,"events":{},"gaps":[]}""", "\u0000\u0000", "[".repeat(200_000))
        for (content in broken) {
            val damaged = MemoryStorage(content.toByteArray())
            val journal = open(damaged)
            val seen = journal.snapshot()
            assertEquals("journal_unreadable", seen.lines.single().reason)
            assertTrue(journal.record(KioskFaultSource.PAGE, "KIOSK_PAGE_BLANK"))
            assertEquals(2, open(damaged).snapshot().pending)
        }
        val unreadable = MemoryStorage("{}".toByteArray()).apply { failRead = true }
        assertEquals(1, open(unreadable).snapshot().dropped)
    }

    @Test fun oneDamagedEntryDoesNotLoseTheOthers() {
        open().fill(2, clock)
        val json = JSONObject(storage.text)
        json.getJSONArray("events").getJSONObject(0).put("code", "SELECT 1")
        json.getJSONArray("gaps").put(JSONObject().put("reason", "whatever"))
        storage.bytes = json.toString().toByteArray()
        val seen = open().snapshot()
        assertEquals(setOf("KIOSK_PAGE_BLANK", "KIOSK_DIAGNOSTIC_GAP"), seen.lines.map { it.code }.toSet())
        assertEquals(setOf("journal_invalid_event", "journal_invalid_gap"), seen.lines.mapNotNull { it.reason }.toSet())
    }

    @Test fun aNewPairingNeverSendsWhatHappenedUnderTheOldOne() {
        val journal = open()
        journal.fill(2, clock)
        journal.recordCrash(null) // A gap of the old pairing too.
        val old = journal.pairingId()
        journal.startPairing()
        assertNotEquals(old, journal.pairingId())
        assertNull(journal.next())
        assertNull("an upload that still holds the old id gets nothing", journal.batch(old, 50))

        journal.record(KioskFaultSource.DEVICE, "KIOSK_DNS")
        val reopened = open()
        assertEquals(journal.pairingId(), reopened.pairingId())
        assertEquals(listOf("KIOSK_DNS"), codesOf(reopened.next()!!.body))
        assertFalse(reopened.next()!!.body.contains(old))
        val seen = reopened.snapshot()
        assertEquals(3, seen.otherPairing)
        assertEquals(1, seen.pending)
        assertTrue(seen.text(ZoneOffset.UTC).contains("KIOSK_PAGE_BLANK"))
    }

    @Test fun aPairingThatCannotBeSavedRemovesTheOldFile() {
        val journal = open()
        journal.fill(2, clock)
        storage.failWrite = true
        journal.startPairing()
        assertNull("a restart must not find the old pairing id", storage.bytes)
        storage.failWrite = false
        assertEquals(0, open().snapshot().pending)
        assertNull(journal.next())
        assertEquals("kept in memory for the screen", 2, journal.snapshot().otherPairing)
    }

    @Test fun setupFaultsAreShownButNeverSent() {
        val journal = open()
        assertTrue(journal.record(KioskFaultSource.SETUP, "KIOSK_NO_PIN"))
        assertNull(journal.next())
        assertTrue("a setup fault must not hide the same device fault",
            journal.record(KioskFaultSource.DEVICE, "KIOSK_NO_PIN"))
        assertEquals(1, journal.next()!!.ids.size)
        assertEquals(1, journal.snapshot().otherPairing)
        assertEquals(1, open().next()!!.ids.size)
    }

    @Test fun repeatedFaultIsRecordedAgainOnlyAfterRecoveryOrTenMinutes() {
        val journal = open()
        assertTrue(journal.record(KioskFaultSource.DEVICE, "KIOSK_NETWORK"))
        repeat(39) { clock.at += 15_000; assertFalse(journal.record(KioskFaultSource.DEVICE, "KIOSK_NETWORK")) }
        assertFalse("a restart does not reset it", open().record(KioskFaultSource.DEVICE, "KIOSK_NETWORK"))
        assertTrue("another code is news", journal.record(KioskFaultSource.DEVICE, "KIOSK_DNS"))
        clock.at += 15_000
        assertTrue(journal.record(KioskFaultSource.DEVICE, "KIOSK_NETWORK"))

        assertTrue(journal.recovered(listOf(KioskFaultSource.DEVICE)))
        assertFalse("recovered once", journal.recovered(listOf(KioskFaultSource.DEVICE)))
        assertTrue(journal.record(KioskFaultSource.DEVICE, "KIOSK_NETWORK"))
        val events = eventsOf(journal.next()!!.body)
        assertEquals(listOf("KIOSK_NETWORK", "KIOSK_DNS", "KIOSK_NETWORK", "KIOSK_RECOVERED", "KIOSK_NETWORK"),
            events.map { it.getJSONObject("context").getString("errorCode") })
        assertEquals("success", events[3].getString("status"))
        assertEquals("same incident", events[0].getString("correlationId"), events[3].getString("correlationId"))
        assertNotEquals("new incident", events[0].getString("correlationId"), events[4].getString("correlationId"))
    }

    @Test fun aWorkingStatusCheckDoesNotCloseAMenuFault() {
        val journal = open()
        journal.record(KioskFaultSource.MENU, "KIOSK_SERVER")
        repeat(20) {
            assertFalse(journal.recovered(listOf(KioskFaultSource.DEVICE)))
            assertFalse(journal.record(KioskFaultSource.MENU, "KIOSK_SERVER"))
        }
        assertFalse(journal.record(KioskFaultSource.DEVICE, "KIOSK_SERVER"))
        journal.recovered(listOf(KioskFaultSource.DEVICE))
        assertEquals(1, journal.snapshot().pending)
        journal.recovered(listOf(KioskFaultSource.MENU))
        assertEquals(listOf("KIOSK_SERVER", "KIOSK_RECOVERED"), codesOf(journal.next()!!.body))
    }

    @Test fun anUnknownOrderIsRecordedOncePerAttempt() {
        val journal = open()
        val unknown = "KIOSK_SUBMISSION_UNKNOWN"
        assertTrue(journal.record(KioskFaultSource.ORDER, unknown))
        repeat(10) { clock.at += DAY / 2; assertFalse(journal.record(KioskFaultSource.ORDER, unknown)) }
        assertFalse(open().record(KioskFaultSource.ORDER, unknown))
        journal.close(KioskFaultSource.ORDER) // Staff cleared it: no claim that it recovered.
        assertTrue("the next attempt is a new one", journal.record(KioskFaultSource.ORDER, unknown))
        journal.recovered(listOf(KioskFaultSource.ORDER))
        assertEquals(listOf(unknown, unknown, "KIOSK_RECOVERED"), codesOf(journal.next()!!.body))
    }

    @Test fun aFullDiskNeverThrowsAndIsShown() {
        storage.failWrite = true
        val journal = open()
        assertTrue(journal.record(KioskFaultSource.PAGE, "KIOSK_PAGE_BLANK"))
        journal.recovered(listOf(KioskFaultSource.PAGE))
        assertFalse(journal.recordCrash(KioskCrash(START, null, null, null)))
        val batch = journal.next()!!
        assertTrue(journal.acknowledge(batch, accepted(batch.body)))
        assertTrue(journal.snapshot().storageFailed)
    }

    @Test fun aWorkingKioskDoesNotRewriteTheFile() {
        val journal = open()
        journal.pairingId()
        val before = storage.writes
        repeat(100) { journal.recovered(KioskFaultSource.entries); journal.close(KioskFaultSource.ORDER); journal.next() }
        assertEquals(before, storage.writes)
    }
}
