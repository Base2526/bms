package com.jachoei.bms.kiosk

/** Sends queued events for the current pairing. Call flush() from one background thread only. */
class KioskDiagnosticUploader(private val journal: KioskDiagnosticJournal, private val transport: KioskTransport,
    private val elapsed: () -> Long, private val random: () -> Double) {
    /** Held in memory only, together with the pairing id it belongs to. Not a data class: no toString. */
    class Target(val origin: String, val credential: String, val pairingId: String)

    private val lock = Any()
    private var target: Target? = null
    private var tokenRejected = false
    private var failures = 0
    private var nextAttemptAt = Long.MIN_VALUE
    private var batchSize = MAX_BATCH
    private var failure: String? = null

    fun pointAt(next: Target?) = synchronized(lock) {
        target = next
        tokenRejected = false
        failures = 0
        nextAttemptAt = Long.MIN_VALUE
        batchSize = MAX_BATCH
        failure = null
    }

    /** A 401 stop ends when the device check works again. The backoff stays, so the two cannot spin. */
    fun deviceVerified() = synchronized(lock) { tokenRejected = false }
    fun lastFailure(): String? = synchronized(lock) { failure }

    fun flush() {
        repeat(MAX_BATCHES_PER_FLUSH) {
            val (to, size) = synchronized(lock) {
                val current = target
                if (current == null || tokenRejected || elapsed() < nextAttemptAt) return
                current to batchSize
            }
            val batch = journal.batch(to.pairingId, size) ?: return
            val reply = try { transport.request(to.origin + PATH, "POST", to.credential, batch.body) }
                catch (_: Exception) { return failed(to, "network_or_timeout") }
            when (reply.status) {
                200 -> {
                    if (!journal.acknowledge(batch, reply.body)) return failed(to, "invalid_acknowledgement")
                    synchronized(lock) {
                        if (target !== to) return
                        failures = 0
                        failure = null
                        batchSize = minOf(MAX_BATCH, batchSize * 2)
                    }
                }
                401 -> {
                    synchronized(lock) { if (target === to) tokenRejected = true }
                    return failed(to, "token_rejected")
                }
                400, 413 -> {
                    // Narrow it down to the one item the server cannot take, then set that one aside.
                    if (batch.ids.size == 1) journal.reject(batch, "payload_rejected")
                    synchronized(lock) { if (target === to) batchSize = maxOf(1, batch.ids.size / 2) }
                    return failed(to, "payload_rejected")
                }
                403 -> return failed(to, "permission_denied")
                429 -> return failed(to, "rate_limited", reply.retryAfter)
                else -> return failed(to, if (reply.status >= 500) "server_error" else "transport_failure",
                    reply.retryAfter)
            }
        }
    }

    private fun failed(to: Target, reason: String, retryAfter: String? = null) = synchronized(lock) {
        if (target !== to) return@synchronized
        failure = reason
        val step = minOf(MAX_BACKOFF_MS, BASE_BACKOFF_MS shl minOf(failures, 10))
        failures += 1
        val backoff = (step * (0.8 + 0.2 * random())).toLong()
        val asked = (retryAfter?.trim()?.toLongOrNull()?.takeIf { it > 0 } ?: 0L).coerceAtMost(MAX_RETRY_AFTER_S) * 1000
        nextAttemptAt = elapsed() + maxOf(backoff, asked)
    }

    companion object {
        const val PATH = "/api/bms/kiosk-diagnostics/events"
        const val MAX_BATCH = 50
        const val BASE_BACKOFF_MS = 30_000L
        const val MAX_BACKOFF_MS = 15L * 60 * 1000
        private const val MAX_RETRY_AFTER_S = 24L * 60 * 60
        private const val MAX_BATCHES_PER_FLUSH = 20
    }
}
