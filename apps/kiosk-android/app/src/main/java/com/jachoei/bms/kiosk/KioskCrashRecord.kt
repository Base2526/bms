package com.jachoei.bms.kiosk

import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream

/** The only facts kept about an app crash. The exception message and stack are never read into it. */
data class KioskCrash(val at: Long, val pairingId: String?, val errorClass: String?, val frame: String?) {
    fun encode(): ByteArray = JSONObject().put("version", 1).put("at", at)
        .put("pairingId", pairingId).put("errorClass", errorClass).put("frame", frame)
        .toString().toByteArray(Charsets.UTF_8)

    companion object {
        private const val PACKAGE = "com.jachoei.bms.kiosk."

        fun of(error: Throwable, at: Long, pairingId: String?): KioskCrash {
            val chain = generateSequence(error) { it.cause }.take(8).toList()
            // Android wraps a lifecycle failure in a RuntimeException, so prefer the cause that ran our code.
            val own = chain.firstOrNull { ownFrame(it) != null } ?: error
            return KioskCrash(at, KioskDiagnosticContract.safeId(pairingId), allowedClass(own), ownFrame(own))
        }

        private fun ownFrame(error: Throwable): String? = error.stackTrace
            .firstOrNull { it.className.startsWith(PACKAGE) }
            ?.let { KioskDiagnosticContract.safeFrame("${it.fileName}:${it.lineNumber}") }

        private fun allowedClass(error: Throwable): String? =
            generateSequence<Class<*>>(error.javaClass) { it.superclass }
                .firstNotNullOfOrNull { KioskDiagnosticContract.safeErrorClass(it.simpleName) }

        fun decode(bytes: ByteArray): KioskCrash? = try {
            val json = JSONObject(String(bytes, Charsets.UTF_8))
            val at = (json.opt("at") as? Number)?.toLong()
            if (at == null || at <= 0) null else KioskCrash(at,
                KioskDiagnosticContract.safeId(json.opt("pairingId")),
                KioskDiagnosticContract.safeErrorClass(json.opt("errorClass")),
                KioskDiagnosticContract.safeFrame(json.opt("frame")))
        } catch (_: Exception) { null }
    }
}

/** One tiny file, written synchronously while the process is dying and read on the next start. */
class KioskCrashFile(private val file: File) {
    private val claimed = File(file.path + ".reading")

    fun write(crash: KioskCrash) {
        val temp = File(file.path + ".tmp")
        FileOutputStream(temp).use { it.write(crash.encode()); it.fd.sync() }
        temp.renameTo(file) // Replaces an older unread note on Android: the latest crash is kept.
    }

    /** Moves the note aside first, so a crash during this same startup cannot be deleted with it. */
    fun claim(): ByteArray? {
        if (!claimed.exists()) file.renameTo(claimed)
        return if (!claimed.exists()) null
            else if (claimed.length() <= 4096) claimed.readBytes() else ByteArray(0)
    }
    fun release() { claimed.delete() }
}

/** Always hands the crash on, so Android still ends the process and shows or logs it as before. */
class KioskCrashHandler(private val previous: Thread.UncaughtExceptionHandler?,
                        private val save: (Throwable) -> Unit) : Thread.UncaughtExceptionHandler {
    override fun uncaughtException(thread: Thread, error: Throwable) {
        try { save(error) } catch (_: Throwable) { /* A failed note must not hide the crash. */ }
        finally { previous?.uncaughtException(thread, error) }
    }

    companion object {
        /** False when it is already installed, for example after the activity was recreated. */
        fun install(save: (Throwable) -> Unit): Boolean = synchronized(this) {
            val current = Thread.getDefaultUncaughtExceptionHandler()
            if (current is KioskCrashHandler) return false
            Thread.setDefaultUncaughtExceptionHandler(KioskCrashHandler(current, save))
            true
        }
    }
}
