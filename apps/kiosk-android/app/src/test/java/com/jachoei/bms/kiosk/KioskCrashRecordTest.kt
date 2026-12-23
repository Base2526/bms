package com.jachoei.bms.kiosk

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.net.UnknownHostException

class KioskCrashRecordTest {
    @get:Rule val folder = TemporaryFolder()
    private val clock = Clock()
    private val pairing = "11111111-1111-4111-8111-111111111111"
    private fun at(type: String, file: String?, line: Int) = StackTraceElement(type, "work", file, line)
    private fun <T : Throwable> T.from(vararg frames: StackTraceElement) = apply { stackTrace = arrayOf(*frames) }
    private val framework = at("android.os.Handler", "Handler.java", 100)
    private val own = at("com.jachoei.bms.kiosk.KioskActivity\$showGuest\$1", "KioskActivity.kt", 512)

    @Test fun roundTripKeepsClassFirstOwnFrameTimeAndPairing() {
        val error = NullPointerException("token bmsk_secret").from(framework, own, at("com.jachoei.bms.kiosk.X", "KioskX.kt", 9))
        val file = KioskCrashFile(File(folder.root, "crash.json"))
        assertNull(file.claim())
        file.write(KioskCrash.of(error, START, pairing))
        val saved = file.claim()!!
        assertEquals(setOf("version", "at", "pairingId", "errorClass", "frame"),
            JSONObject(String(saved, Charsets.UTF_8)).fields().keys)
        assertEquals(KioskCrash(START, pairing, "NullPointerException", "KioskActivity.kt:512"), KioskCrash.decode(saved))
        file.write(KioskCrash(START + 1, pairing, null, null)) // Crashed again before the first note was queued.
        assertArrayEquals(saved, file.claim())
        file.release()
        assertEquals(START + 1, KioskCrash.decode(file.claim()!!)!!.at)
        file.release()
        assertNull(file.claim())
    }

    @Test fun wrappedLifecycleFailureNamesTheCauseThatRanOurCode() {
        val cause = IllegalStateException("x").from(own)
        val crash = KioskCrash.of(RuntimeException("Unable to start activity", cause).from(framework), START, pairing)
        assertEquals("IllegalStateException", crash.errorClass)
        assertEquals("KioskActivity.kt:512", crash.frame)
    }

    @Test fun onlyAllowlistedNamesAreKept() {
        class CustomerSomchaiException : Exception()
        assertNull(KioskCrash.of(CustomerSomchaiException(), START, pairing).errorClass)
        assertEquals("a subclass is named by its allowed parent", "IOException",
            KioskCrash.of(UnknownHostException("shop.test"), START, pairing).errorClass)
        assertNull(KioskCrash.of(Exception().from(framework), START, pairing).frame)
        for (frame in listOf(at("com.jachoei.bms.kiosk.A", "ร้าน.kt", 1), at("com.jachoei.bms.kiosk.A", null, 1),
            at("com.jachoei.bms.kiosk.A", "KioskA.kt", -1)))
            assertNull(KioskCrash.of(Exception().from(frame), START, pairing).frame)
        assertNull(KioskCrash.of(Exception(), START, "shop-1").pairingId)
        for (bytes in listOf("", "{", "{}", """{"at":"now"}""")) assertNull(KioskCrash.decode(bytes.toByteArray()))
    }

    @Test fun previousHandlerIsAlwaysCalled() {
        val seen = mutableListOf<Throwable>()
        val previous = Thread.UncaughtExceptionHandler { _, error -> seen += error }
        val error = IllegalStateException("x")
        KioskCrashHandler(previous) { }.uncaughtException(Thread.currentThread(), error)
        KioskCrashHandler(previous) { throw java.io.IOException("disk full") }.uncaughtException(Thread.currentThread(), error)
        KioskCrashHandler(previous) { throw OutOfMemoryError() }.uncaughtException(Thread.currentThread(), error)
        assertEquals(listOf<Throwable>(error, error, error), seen)
    }

    @Test fun recreatingTheActivityDoesNotInstallTwice() {
        val original = Thread.getDefaultUncaughtExceptionHandler()
        val calls = mutableListOf<String>()
        try {
            Thread.setDefaultUncaughtExceptionHandler { _, _ -> calls += "previous" }
            assertTrue(KioskCrashHandler.install { calls += "save" })
            assertFalse(KioskCrashHandler.install { calls += "second" })
            Thread { throw IllegalStateException("x") }.apply { start(); join() }
            assertEquals(listOf("save", "previous"), calls)
        } finally { Thread.setDefaultUncaughtExceptionHandler(original) }
    }

    @Test fun nextStartReportsTheCrashUnderThePairingItHappenedIn() {
        val storage = MemoryStorage()
        val journal = KioskDiagnosticJournal(storage, "0.1.0", clock)
        val current = journal.pairingId()
        clock.at += MINUTE
        assertTrue(journal.recordCrash(KioskCrash(START, current, "NullPointerException", "KioskActivity.kt:512")))
        val event = eventsOf(journal.batch(current, 50)!!.body).single()
        assertEquals("kiosk.app", event.getString("action"))
        assertEquals("2025-12-23T00:00:00.000Z", event.getString("occurredAt"))
        assertEquals("KIOSK_APP_CRASHED", event.getJSONObject("context").getString("errorCode"))
        assertEquals("NullPointerException", event.getJSONObject("context").getString("errorClass"))
        assertEquals("KioskActivity.kt:512", event.getJSONObject("context").getString("frame"))

        journal.startPairing()
        journal.recordCrash(KioskCrash(START, current, null, null))
        assertNull("a crash of the old pairing is not sent", journal.batch(journal.pairingId(), 50))
        assertEquals(2, journal.snapshot().otherPairing)
    }

    @Test fun startupReportsAndRemovesTheNoteOnce() {
        val file = KioskCrashFile(File(folder.root, "crash.json"))
        val storage = MemoryStorage()
        file.write(KioskCrash(START, null, "OutOfMemoryError", null))
        val log = KioskDiagnostics(storage, file, "0.1.0", FakeTransport(), clock, Clock(0))
        log.startPairing() // Runs after the startup work on the same thread.
        assertNull(file.claim())
        assertEquals(1, Regex("KIOSK_APP_CRASHED").findAll(JSONObject(storage.text).getJSONArray("events").toString()).count())
    }
}
