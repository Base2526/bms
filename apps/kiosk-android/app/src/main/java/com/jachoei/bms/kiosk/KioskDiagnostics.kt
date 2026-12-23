package com.jachoei.bms.kiosk

import android.content.Context
import android.os.SystemClock
import android.util.AtomicFile
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileNotFoundException
import java.io.IOException
import java.util.concurrent.ExecutionException
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Process-wide fault log. The screens only enqueue here: file work runs on one thread and uploads
 * on another, so neither can delay a PIN check, a status check, an order or the crash handler.
 */
class KioskDiagnostics(storage: KioskDiagnosticStorage, private val crashes: KioskCrashFile, appVersion: String,
    transport: KioskTransport, private val now: () -> Long, elapsed: () -> Long,
    random: () -> Double = Math::random) : KioskFaultLog {
    private val journal = KioskDiagnosticJournal(storage, appVersion, now)
    private val uploader = KioskDiagnosticUploader(journal, transport, elapsed, random)
    private val disk = thread("kiosk-diagnostics-disk")
    private val network = thread("kiosk-diagnostics-upload")
    private val flushQueued = AtomicBoolean(false)

    init {
        onDisk {
            crashes.claim()?.let { if (journal.recordCrash(KioskCrash.decode(it))) crashes.release() }
        }
    }

    override fun record(source: KioskFaultSource, code: String, details: KioskFaultDetails) =
        onDisk { if (journal.record(source, code, details)) flush() }

    override fun recovered(vararg sources: KioskFaultSource) =
        onDisk { if (journal.recovered(sources.toList())) flush() }

    override fun close(source: KioskFaultSource) = onDisk { journal.close(source) }

    /** Uploads start only after this names the saved pairing. The credential stays in memory. */
    fun configure(url: KioskUrl, credential: String) = onDisk {
        uploader.pointAt(KioskDiagnosticUploader.Target(url.origin, credential, journal.pairingId()))
        flush()
    }

    /** Waits for a short disk write, so never call it on the UI thread. Call before saving the config. */
    @Throws(InterruptedException::class)
    fun startPairing() {
        try {
            disk.submit(Runnable { uploader.pointAt(null); journal.startPairing() }).get()
        } catch (_: ExecutionException) { /* Diagnostics must not block pairing. */ }
    }

    fun deviceVerified() { uploader.deviceVerified() }

    fun flush() {
        if (flushQueued.compareAndSet(false, true)) quietly(network) {
            flushQueued.set(false)
            uploader.flush()
        }
    }

    /** The callback runs on the disk thread. */
    fun snapshot(show: (KioskDiagnosticSnapshot, String?) -> Unit) =
        onDisk { show(journal.snapshot(), uploader.lastFailure()) }

    fun saveCrash(error: Throwable) = crashes.write(KioskCrash.of(error, now(), journal.knownPairingId))

    private fun onDisk(work: () -> Unit) = quietly(disk, work)
    private fun quietly(executor: ExecutorService, work: () -> Unit) {
        try { executor.execute { try { work() } catch (_: Throwable) { /* Never crash the kiosk to log it. */ } } }
        catch (_: Exception) { }
    }
    private fun thread(name: String): ExecutorService =
        Executors.newSingleThreadExecutor { task -> Thread(task, name).apply { isDaemon = true } }

    companion object {
        private var instance: KioskDiagnostics? = null

        /** One instance and one crash handler per process, however often the activity is recreated. */
        fun get(context: Context): KioskDiagnostics = synchronized(this) {
            instance ?: run {
                val folder = context.applicationContext.noBackupFilesDir
                KioskDiagnostics(AtomicDiagnosticStorage(File(folder, "kiosk-diagnostics.json")),
                    KioskCrashFile(File(folder, "kiosk-crash.json")), BuildConfig.VERSION_NAME,
                    HttpsKioskTransport(), System::currentTimeMillis, SystemClock::elapsedRealtime)
                    .also { instance = it; KioskCrashHandler.install(it::saveCrash) }
            }
        }
    }
}

private class AtomicDiagnosticStorage(path: File) : KioskDiagnosticStorage {
    private val file = AtomicFile(path)

    override fun read(): ByteArray? {
        val input = try { file.openRead() } catch (error: FileNotFoundException) {
            if (file.baseFile.exists()) throw error
            return null
        }
        return input.use { stream ->
            val output = ByteArrayOutputStream()
            val buffer = ByteArray(8192)
            while (true) {
                val count = stream.read(buffer)
                if (count < 0) break
                if (output.size() + count > MAX_BYTES) throw IOException("Diagnostic queue exceeds limit")
                output.write(buffer, 0, count)
            }
            output.toByteArray()
        }
    }

    override fun write(bytes: ByteArray) {
        val stream = file.startWrite()
        try { stream.write(bytes); file.finishWrite(stream) }
        catch (error: Exception) { file.failWrite(stream); throw error }
    }

    override fun delete() { file.delete() }

    private companion object { const val MAX_BYTES = 1_048_576 }
}
