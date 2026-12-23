package com.jachoei.bms.kiosk

/**
 * Kotlin copy of packages/pos-client-core/src/kioskDiagnostics.ts, plus the gap/reject reasons of
 * apps/desktop/src/connection-diagnostics.mjs. A contract test reads these literals, so keep each
 * list a plain setOf("..."). Nothing outside these lists may enter the diagnostic queue.
 */
object KioskDiagnosticContract {
    val ACTIONS = setOf(
        "kiosk.startup", "kiosk.app", "kiosk.renderer", "kiosk.page", "kiosk.connection",
        "kiosk.maintenance", "kiosk.submission", "kiosk.printer", "kiosk.diagnostic_gap",
        "kiosk.unknown_operation",
    )

    val CODES = setOf(
        "KIOSK_STARTUP_FAILED", "KIOSK_STORAGE", "KIOSK_LOCK_TASK_REQUIRED", "KIOSK_APP_CRASHED",
        "KIOSK_RENDERER_CRASHED",
        "KIOSK_PAGE_NETWORK", "KIOSK_PAGE_UNAVAILABLE", "KIOSK_PAGE_BLANK", "KIOSK_PAGE_TIMEOUT", "KIOSK_PAGE_BLOCKED",
        "KIOSK_NETWORK", "KIOSK_DNS", "KIOSK_TIMEOUT", "KIOSK_TLS", "KIOSK_SERVER",
        "KIOSK_REDIS_UNAVAILABLE", "KIOSK_RATE_LIMITED", "KIOSK_INVALID_RESPONSE", "KIOSK_REDIRECT",
        "KIOSK_BINDING", "KIOSK_URL_UNAVAILABLE", "KIOSK_WRONG_BRANCH", "KIOSK_PIN_CHANGED",
        "KIOSK_NO_PIN", "KIOSK_REVOKED", "KIOSK_PIN_LOCKED",
        "KIOSK_SUBMISSION_UNKNOWN",
        "KIOSK_PRINTER_NOT_CONFIGURED", "KIOSK_PRINTER_UNREACHABLE", "KIOSK_PRINTER_TIMEOUT",
        "KIOSK_PRINTER_NOT_READY", "KIOSK_PRINT_UNKNOWN",
        "KIOSK_RECOVERED", "KIOSK_DIAGNOSTIC_GAP", "KIOSK_UNKNOWN_ERROR",
    )

    val ERROR_CLASSES = setOf(
        "NullPointerException", "IllegalStateException", "IllegalArgumentException",
        "IndexOutOfBoundsException", "ArrayIndexOutOfBoundsException", "StringIndexOutOfBoundsException",
        "ClassCastException", "ConcurrentModificationException", "NoSuchElementException",
        "NumberFormatException", "ArithmeticException", "UnsupportedOperationException",
        "SecurityException", "RuntimeException", "OutOfMemoryError", "StackOverflowError",
        "BadTokenException", "NetworkOnMainThreadException", "RejectedExecutionException",
        "JSONException", "IOException", "ActivityNotFoundException",
        "UninitializedPropertyAccessException", "KotlinNullPointerException",
    )

    val REASONS = setOf(
        "local_retention", "local_capacity", "gap_summary_rotated", "journal_invalid_event",
        "journal_invalid_gap", "journal_unreadable", "server_rejected", "event_too_old",
        "clock_ahead", "invalid_time", "invalid_event", "invalid_event_id", "invalid_location",
        "invalid_device", "invalid_category", "invalid_action", "invalid_status", "invalid_correlation_id",
        "batch_limit", "token_rejected", "permission_denied", "payload_rejected",
        "invalid_acknowledgement", "rate_limited", "server_error", "network_or_timeout",
        "transport_failure",
    )

    private val FRAME = Regex("(?:Kiosk|Restaurant|Retail|Secure|Guest|Url)[A-Za-z]{0,40}\\.kt:[1-9][0-9]{0,4}")
    private val ID = Regex("[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}")
    private val VERSION = Regex("[0-9]{1,4}\\.[0-9]{1,4}\\.[0-9]{1,4}(?:[-+][A-Za-z0-9][A-Za-z0-9.-]{0,60})?")

    fun safeErrorClass(value: Any?): String? = (value as? String)?.takeIf { it in ERROR_CLASSES }
    fun safeFrame(value: Any?): String? = (value as? String)?.takeIf(FRAME::matches)
    fun safeId(value: Any?): String? = (value as? String)?.takeIf(ID::matches)
    fun safeVersion(value: Any?): String? = (value as? String)?.takeIf(VERSION::matches)
    fun safeReason(value: Any?): String? = (value as? String)?.takeIf { it in REASONS }

    fun statusOf(code: String): String = when (code) {
        "KIOSK_RECOVERED" -> "success"
        "KIOSK_DIAGNOSTIC_GAP", "KIOSK_PIN_LOCKED", "KIOSK_RATE_LIMITED",
        "KIOSK_PRINTER_NOT_CONFIGURED" -> "warning"
        else -> "error"
    }

    /** Null means an expected answer (wrong PIN, paused shop, changed price), not a device fault. */
    fun codeForApiError(code: String): String? = when (code) {
        "NETWORK" -> "KIOSK_NETWORK"
        "DNS_ERROR" -> "KIOSK_DNS"
        "TIMEOUT" -> "KIOSK_TIMEOUT"
        "TLS_ERROR" -> "KIOSK_TLS"
        "SERVER" -> "KIOSK_SERVER"
        "REDIS_UNAVAILABLE" -> "KIOSK_REDIS_UNAVAILABLE"
        "RATE_LIMITED" -> "KIOSK_RATE_LIMITED"
        "INVALID_RESPONSE" -> "KIOSK_INVALID_RESPONSE"
        "REDIRECT" -> "KIOSK_REDIRECT"
        "BINDING" -> "KIOSK_BINDING"
        "URL_UNAVAILABLE" -> "KIOSK_URL_UNAVAILABLE"
        "WRONG_BRANCH" -> "KIOSK_WRONG_BRANCH"
        "PIN_CHANGED" -> "KIOSK_PIN_CHANGED"
        "NO_PIN" -> "KIOSK_NO_PIN"
        "REVOKED" -> "KIOSK_REVOKED"
        "LOCKED" -> "KIOSK_PIN_LOCKED"
        // The shared contract has no code for a plain 401/403; httpStatus tells them apart.
        "AUTHENTICATION", "PERMISSION" -> "KIOSK_UNKNOWN_ERROR"
        else -> null
    }

    fun codeForPrinter(state: KioskPrinterState?): String = when (state) {
        KioskPrinterState.COVER_OPEN, KioskPrinterState.PAPER_OUT, KioskPrinterState.OFFLINE ->
            "KIOSK_PRINTER_NOT_READY"
        KioskPrinterState.TIMEOUT -> "KIOSK_PRINTER_TIMEOUT"
        KioskPrinterState.UNAVAILABLE -> "KIOSK_PRINTER_UNREACHABLE"
        else -> "KIOSK_PRINT_UNKNOWN"
    }
}

/**
 * Which part of the shell failed. Recovery is per source, so a working status check never closes a
 * menu fault. SETUP uses a credential that is not saved yet, so its events stay on the device.
 */
enum class KioskFaultSource(val action: String, val uploadable: Boolean = true) {
    APP("kiosk.app"),
    STORAGE("kiosk.startup"),
    LOCK_TASK("kiosk.startup"),
    RENDERER("kiosk.renderer"),
    PAGE("kiosk.page"),
    DEVICE("kiosk.connection"),
    MENU("kiosk.connection"),
    SETUP("kiosk.connection", uploadable = false),
    PIN("kiosk.maintenance"),
    /** Stays open for one saved order attempt, so polling or a restart cannot repeat it. */
    ORDER("kiosk.submission"),
    ORDER_STORAGE("kiosk.submission"),
    PRINTER("kiosk.printer"),
}

/** Numbers only: there is deliberately no field for a message, URL, name or address. */
data class KioskFaultDetails(val httpStatus: Int? = null, val durationMs: Long? = null,
                             val nativeCode: Int? = null)

/** What the screens may call. Every call returns at once and never throws. */
interface KioskFaultLog {
    fun record(source: KioskFaultSource, code: String, details: KioskFaultDetails = KioskFaultDetails())
    fun recovered(vararg sources: KioskFaultSource)
    /** Forget an open fault without claiming that it was resolved. */
    fun close(source: KioskFaultSource)
}

object NoKioskFaultLog : KioskFaultLog {
    override fun record(source: KioskFaultSource, code: String, details: KioskFaultDetails) = Unit
    override fun recovered(vararg sources: KioskFaultSource) = Unit
    override fun close(source: KioskFaultSource) = Unit
}

fun KioskFaultLog.recordApiError(source: KioskFaultSource, error: KioskApiError, durationMs: Long? = null) {
    KioskDiagnosticContract.codeForApiError(error.code)?.let {
        record(source, it, KioskFaultDetails(httpStatus = error.httpStatus, durationMs = durationMs))
    }
}
