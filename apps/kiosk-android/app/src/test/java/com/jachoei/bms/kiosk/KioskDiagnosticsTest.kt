package com.jachoei.bms.kiosk

import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.IOException
import java.time.ZoneOffset
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

class KioskDiagnosticsTest {
    @get:Rule val folder = TemporaryFolder()
    private val clock = Clock()
    private val credential = "bmsk_" + "S".repeat(43)
    private val url = KioskUrlPolicy.parse("https://jachoei.com/kiosk/" + "T".repeat(43))!!
    private fun crashes() = KioskCrashFile(File(folder.root, "crash.json"))
    private fun waitUntil(ready: () -> Boolean) {
        val until = System.nanoTime() + 5_000_000_000
        while (!ready()) { if (System.nanoTime() > until) fail("timed out"); Thread.sleep(5) }
    }
    private fun snapshot(log: KioskDiagnostics): Pair<KioskDiagnosticSnapshot, String?> {
        val done = CountDownLatch(1)
        var result: Pair<KioskDiagnosticSnapshot, String?>? = null
        log.snapshot { snapshot, failure -> result = snapshot to failure; done.countDown() }
        assertTrue(done.await(5, TimeUnit.SECONDS))
        return result!!
    }

    @Test fun aHangingUploadDelaysNeitherRecordingNorPairing() {
        val hang = CountDownLatch(1)
        val transport = FakeTransport { hang.await(); throw IOException() }
        val log = KioskDiagnostics(MemoryStorage(), crashes(), "0.1.0", transport, clock, Clock(0))
        try {
            log.configure(url, credential)
            log.record(KioskFaultSource.PAGE, "KIOSK_PAGE_BLANK")
            waitUntil { transport.calls.size == 1 }
            repeat(20) { log.flush() }
            log.record(KioskFaultSource.DEVICE, "KIOSK_DNS")
            assertEquals(2, snapshot(log).first.pending)
            log.startPairing()
            assertEquals(2, snapshot(log).first.otherPairing)
            assertEquals("one upload at a time", 1, transport.calls.size)
        } finally { hang.countDown() }
    }

    @Test fun brokenStorageAndTransportNeverReachTheCaller() {
        val storage = MemoryStorage().apply { failRead = true; failWrite = true }
        val transport = FakeTransport { throw IllegalStateException("bug") }
        val log = KioskDiagnostics(storage, KioskCrashFile(folder.root), "0.1.0", transport, clock, Clock(0))
        log.configure(url, credential)
        log.record(KioskFaultSource.PAGE, "KIOSK_PAGE_BLANK")
        log.recovered(KioskFaultSource.PAGE)
        log.close(KioskFaultSource.ORDER)
        log.startPairing()
        assertTrue(snapshot(log).first.storageFailed)
    }

    /** Hostile text goes into every input that takes text; none of it may come out anywhere. */
    @Test fun nothingPrivateReachesTheFileTheUploadOrTheScreen() {
        val hostile = listOf(credential, "T".repeat(43), "jachoei.com", "https://", "987654", "somchai@example.com",
            "ร้านสมชาย", "192.168.1.77", "a1b2c3d4", "SELECT")
        val poison = hostile.joinToString(" ")
        val folderCrash = crashes()
        val storage = MemoryStorage()
        val transport = FakeTransport { body -> HttpReply(200, reply(body, { "rejected" }, poison)) }
        val outputs = mutableListOf<String>()

        fun run(version: String) {
            val log = KioskDiagnostics(storage, folderCrash, version, transport, clock, Clock(0))
            log.configure(url, credential)
            for (source in KioskFaultSource.entries) {
                log.record(source, poison)
                log.recordApiError(source, KioskApiError(poison))
                log.recordApiError(source, KioskApiError("NETWORK", 987654), 987654)
                log.record(source, "KIOSK_PAGE_NETWORK", KioskFaultDetails(987654, 987654, 987654))
            }
            snapshot(log) // The startup work is done, so the note below stays until the next start.
            log.saveCrash(IOException(poison, SecurityException(poison)).apply {
                stackTrace = arrayOf(StackTraceElement("com.jachoei.bms.kiosk.$poison", poison, poison, 987654))
            })
            outputs += File(folder.root, "crash.json").readText()
            waitUntil { snapshot(log).first.pending == 0 }
            outputs += snapshot(log).let { it.first.text(ZoneOffset.UTC) + it.second }
            outputs += storage.text
        }
        run(poison)
        // A tampered queue and crash note are rebuilt through the same lists.
        fun tampered(text: String) = text.replace(Regex("\"(code|action|rejected|appVersion|reason|errorClass|frame|correlationId)\":\"[^\"]*\""))
            { "\"${it.groupValues[1]}\":\"$poison\"" }
        assertTrue(tampered(storage.text).contains(poison))
        storage.bytes = tampered(storage.text).toByteArray()
        File(folder.root, "crash.json").writeText("""{"at":$START,"pairingId":"$poison","errorClass":"$poison","frame":"$poison"}""")
        clock.at += DAY
        run("0.1.0")

        outputs += transport.calls.map { it.body }
        assertTrue(transport.calls.isNotEmpty())
        assertTrue("the outputs are real", outputs.any { it.contains("KIOSK_UNKNOWN_ERROR") } &&
            outputs.any { it.contains("KIOSK_APP_CRASHED") })
        for (output in outputs) for (secret in hostile)
            assertFalse("leaked $secret", output.contains(secret, ignoreCase = true))
        // The credential travels only in the header the server already reads.
        assertTrue(transport.calls.all { it.credential == credential && it.url.startsWith(url.origin + "/api/bms/kiosk-diagnostics/") })
    }
}
