package com.jachoei.bms.kiosk

import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale
import java.util.UUID

interface KioskDiagnosticStorage {
    /** Null when there is no file yet; throws when a file exists but cannot be read. */
    fun read(): ByteArray?
    fun write(bytes: ByteArray)
    fun delete()
}

/** One request body and the ids that its acknowledgement must name, in the same order. */
class KioskDiagnosticBatch(val ids: List<String>, val body: String)

enum class KioskDiagnosticDelivery { PENDING, REJECTED, OTHER_PAIRING }
data class KioskDiagnosticLine(val at: Long, val action: String, val code: String,
    val delivery: KioskDiagnosticDelivery, val reason: String?, val count: Int = 1)
data class KioskDiagnosticSnapshot(val pending: Int, val rejected: Int, val otherPairing: Int,
    val dropped: Int, val storageFailed: Boolean, val lines: List<KioskDiagnosticLine>) {
    /** The only copy staff can read off the device: times, codes and delivery state. */
    fun text(zone: ZoneId): String {
        val clock = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss", Locale.ROOT).withZone(zone)
        return lines.joinToString("\n") { line ->
            val state = when (line.delivery) {
                KioskDiagnosticDelivery.PENDING -> "รอส่ง"
                KioskDiagnosticDelivery.REJECTED -> "server ไม่รับ"
                KioskDiagnosticDelivery.OTHER_PAIRING -> "ไม่ส่ง (ก่อนจับคู่ปัจจุบัน)"
            }
            listOfNotNull(clock.format(Instant.ofEpochMilli(line.at)), line.code, line.action,
                line.reason, if (line.count > 1) "×${line.count}" else null, state).joinToString(" · ")
        }
    }
}

/**
 * Durable queue of coded kiosk faults. It never stores a credential, URL, name, PIN, order or
 * exception text: every field is a number, a random id or a literal of KioskDiagnosticContract.
 * Events carry the random pairing id they happened under; only the current pairing is ever sent.
 */
class KioskDiagnosticJournal(private val storage: KioskDiagnosticStorage, appVersion: String,
    private val now: () -> Long, private val newId: () -> String = { UUID.randomUUID().toString() }) {
    private class Event(val id: String, val at: Long, val pairingId: String, val action: String,
        val code: String, val correlationId: String?, val details: KioskFaultDetails,
        val appVersion: String, val errorClass: String?, val frame: String?, var rejected: String? = null)
    /** Once sent, a gap no longer grows: a late acknowledgement may delete only what it reported. */
    private class Gap(val id: String, val pairingId: String, val reason: String, var count: Int,
        var from: Long, var to: Long, var recordedAt: Long, var sent: Boolean = false,
        var rejected: String? = null)
    private class Fault(val source: KioskFaultSource, val code: String, var at: Long, val correlationId: String)
    private class State(var pairingId: String) {
        val events = mutableListOf<Event>()
        val gaps = mutableListOf<Gap>()
        val faults = mutableListOf<Fault>()
    }

    private val appVersion = KioskDiagnosticContract.safeVersion(appVersion) ?: "0.0.0"
    private val setupPairingId = newId()
    private var state: State? = null
    private var storageFailed = false
    /** For the crash handler, which must not wait for a lock or a disk read. */
    @Volatile var knownPairingId: String? = null
        private set

    @Synchronized fun pairingId(): String = loaded().pairingId

    /** Returns true when a new event was queued, false when flood control kept it out. */
    @Synchronized fun record(source: KioskFaultSource, code: String,
                             details: KioskFaultDetails = KioskFaultDetails()): Boolean {
        val state = loaded()
        val safeCode = if (code in KioskDiagnosticContract.CODES) code else "KIOSK_UNKNOWN_ERROR"
        val fault = openFault(state, source, safeCode) ?: return false
        add(state, Event(newId(), fault.at, if (source.uploadable) state.pairingId else setupPairingId,
            source.action, safeCode, fault.correlationId, sanitized(details), appVersion, null, null))
        return true
    }

    /** One KIOSK_RECOVERED per area, and only after every open fault of that area is gone. */
    @Synchronized fun recovered(sources: Collection<KioskFaultSource>): Boolean {
        val state = loaded()
        val closed = state.faults.filter { it.source in sources }
        if (closed.isEmpty()) return false
        state.faults.removeAll(closed)
        for ((_, group) in closed.groupBy { it.source.action to it.source.uploadable }) {
            val source = group[0].source
            if (state.faults.any { sameArea(it.source, source) }) continue
            state.events += Event(newId(), now(), if (source.uploadable) state.pairingId else setupPairingId,
                source.action, "KIOSK_RECOVERED", group[0].correlationId, KioskFaultDetails(), appVersion, null, null)
        }
        rotate(state)
        save(state)
        return true
    }

    @Synchronized fun close(source: KioskFaultSource) {
        val state = loaded()
        if (state.faults.removeAll { it.source == source }) save(state)
    }

    /** Null means a crash note existed but was unreadable. True once the result is safely on disk. */
    @Synchronized fun recordCrash(crash: KioskCrash?): Boolean {
        val state = loaded()
        val time = now()
        if (crash == null) addGap(state, state.pairingId, "journal_invalid_event", 1, time, time)
        else {
            val pairing = crash.pairingId ?: state.pairingId
            val fault = if (pairing == state.pairingId) openFault(state, KioskFaultSource.APP, "KIOSK_APP_CRASHED")
                else Fault(KioskFaultSource.APP, "KIOSK_APP_CRASHED", time, newId())
            if (fault != null) state.events += Event(newId(), minOf(crash.at, time), pairing,
                fault.source.action, fault.code, fault.correlationId, KioskFaultDetails(), appVersion,
                KioskDiagnosticContract.safeErrorClass(crash.errorClass), KioskDiagnosticContract.safeFrame(crash.frame))
        }
        rotate(state)
        return save(state)
    }

    /**
     * Must finish before a different URL or credential is saved. If the new id cannot be made
     * durable the file is removed, because a restart would otherwise send this shop's old events
     * with the next shop's credential.
     */
    @Synchronized fun startPairing() {
        val state = loaded()
        state.pairingId = newId()
        state.faults.clear()
        knownPairingId = state.pairingId
        save(state)
        val durable = try { storage.read()?.let { decode(it).pairingId } == state.pairingId }
            catch (_: Exception) { false }
        if (!durable) try { storage.delete() } catch (_: Exception) { storageFailed = true }
    }

    /** Only the current pairing can be read out for sending; any other id gets nothing. */
    @Synchronized fun batch(pairingId: String, limit: Int): KioskDiagnosticBatch? {
        val state = loaded()
        if (pairingId != state.pairingId || limit < 1) return null
        rotate(state)
        val gaps = state.gaps.filter { it.pairingId == pairingId && it.rejected == null }.take(limit)
        val events = state.events.filter { it.pairingId == pairingId && it.rejected == null }.take(limit - gaps.size)
        if (gaps.isEmpty() && events.isEmpty()) return null
        if (gaps.any { !it.sent }) {
            gaps.forEach { it.sent = true }
            save(state)
        }
        val items = JSONArray()
        gaps.forEach { items.put(uploadGap(it)) }
        events.forEach { items.put(uploadEvent(it)) }
        return KioskDiagnosticBatch(gaps.map { it.id } + events.map { it.id },
            JSONObject().put("events", items).toString())
    }

    /** All or nothing: an answer that does not name exactly this batch deletes nothing. */
    @Synchronized fun acknowledge(batch: KioskDiagnosticBatch, reply: String): Boolean {
        val outcome = try {
            val results = JSONObject(reply).getJSONArray("results")
            if (results.length() != batch.ids.size) return false
            batch.ids.mapIndexed { index, id ->
                val item = results.getJSONObject(index)
                val status = item.opt("status")
                if ((item.opt("index") as? Number)?.toDouble() != index.toDouble() || item.opt("eventId") != id ||
                    status !in setOf("accepted", "duplicate", "rejected")) return false
                id to if (status == "rejected")
                    KioskDiagnosticContract.safeReason(item.opt("reason")) ?: "server_rejected" else null
            }.toMap()
        } catch (_: Exception) { return false }
        settle(outcome)
        return true
    }

    /** Keep an unsendable batch for the maintenance screen instead of retrying it forever. */
    @Synchronized fun reject(batch: KioskDiagnosticBatch, reason: String) =
        settle(batch.ids.associateWith { KioskDiagnosticContract.safeReason(reason) ?: "server_rejected" })

    @Synchronized fun snapshot(limit: Int = 50): KioskDiagnosticSnapshot {
        val state = loaded()
        fun delivery(pairing: String, rejected: String?) = when {
            rejected != null -> KioskDiagnosticDelivery.REJECTED
            pairing == state.pairingId -> KioskDiagnosticDelivery.PENDING
            else -> KioskDiagnosticDelivery.OTHER_PAIRING
        }
        val lines = state.events.map { KioskDiagnosticLine(it.at, it.action, it.code,
            delivery(it.pairingId, it.rejected), it.rejected) } +
            state.gaps.map { KioskDiagnosticLine(it.recordedAt, "kiosk.diagnostic_gap", "KIOSK_DIAGNOSTIC_GAP",
                delivery(it.pairingId, it.rejected), it.rejected ?: it.reason, it.count) }
        fun count(kind: KioskDiagnosticDelivery) = lines.count { it.delivery == kind }
        return KioskDiagnosticSnapshot(count(KioskDiagnosticDelivery.PENDING),
            count(KioskDiagnosticDelivery.REJECTED), count(KioskDiagnosticDelivery.OTHER_PAIRING),
            state.gaps.sumOf { it.count }, storageFailed, lines.sortedByDescending { it.at }.take(limit))
    }

    private fun sameArea(a: KioskFaultSource, b: KioskFaultSource) =
        a.action == b.action && a.uploadable == b.uploadable

    /** Null when the same action and code is still open and was reported within ten minutes. */
    private fun openFault(state: State, source: KioskFaultSource, code: String): Fault? {
        val time = now()
        val twins = state.faults.filter { it.code == code && sameArea(it.source, source) }
        val own = twins.firstOrNull { it.source == source }
        if (own != null && source == KioskFaultSource.ORDER) return null
        val recent = twins.firstOrNull { time - it.at in 0 until REPEAT_MS }
        if (own == null) state.faults += Fault(source, code, recent?.at ?: time,
            twins.firstOrNull()?.correlationId ?: newId())
        if (recent != null) {
            if (own == null) save(state)
            return null
        }
        twins.forEach { it.at = time }
        return own ?: state.faults.last()
    }

    private fun add(state: State, event: Event) {
        state.events += event
        rotate(state)
        save(state)
    }

    private fun settle(outcome: Map<String, String?>) {
        val state = loaded()
        state.events.removeAll { it.id in outcome && outcome[it.id] == null }
        state.gaps.removeAll { it.id in outcome && outcome[it.id] == null }
        state.events.forEach { event -> outcome[event.id]?.let { event.rejected = it } }
        state.gaps.forEach { gap -> outcome[gap.id]?.let { gap.rejected = it } }
        save(state)
    }

    private fun rotate(state: State) {
        val cutoff = now() - MAX_AGE_MS
        val old = state.events.filter { it.at < cutoff }
        state.events.removeAll(old)
        old.forEach { addGap(state, it.pairingId, "local_retention", 1, it.at, it.at) }
        while (state.events.size > MAX_EVENTS) state.events.removeAt(0).let {
            addGap(state, it.pairingId, "local_capacity", 1, it.at, it.at)
        }
    }

    private fun addGap(state: State, pairingId: String, reason: String, count: Int, from: Long, to: Long) {
        val open = state.gaps.lastOrNull { it.pairingId == pairingId && it.reason == reason &&
            !it.sent && it.rejected == null }
        if (open != null) {
            open.count += count
            open.from = minOf(open.from, from)
            open.to = maxOf(open.to, to)
            open.recordedAt = now()
            return
        }
        state.gaps += Gap(newId(), pairingId, reason, count, from, to, now())
        while (state.gaps.size > MAX_GAPS) {
            // Old pairings are never sent, so they may share a summary; the current one never joins them.
            val group = state.gaps.filter { it.pairingId != state.pairingId }.takeIf { it.size >= 2 }
                ?: state.gaps.filter { it.pairingId == state.pairingId }
            val (first, second) = group
            state.gaps.removeAll(setOf(first, second))
            state.gaps.add(0, Gap(newId(), first.pairingId, "gap_summary_rotated", first.count + second.count,
                minOf(first.from, second.from), maxOf(first.to, second.to), now()))
        }
    }

    private fun sanitized(value: KioskFaultDetails) = KioskFaultDetails(
        value.httpStatus?.takeIf { it in 100..599 },
        value.durationMs?.takeIf { it in 0..120_000 },
        value.nativeCode?.takeIf { it in -9999..9999 })

    private fun iso(at: Long): String = ISO.format(Instant.ofEpochMilli(at))

    private fun uploadEvent(event: Event): JSONObject = JSONObject()
        .put("eventId", event.id).put("occurredAt", iso(event.at)).put("action", event.action)
        .put("status", KioskDiagnosticContract.statusOf(event.code))
        .put("correlationId", event.correlationId ?: JSONObject.NULL)
        .put("context", JSONObject().put("errorCode", event.code).put("platform", "android")
            .put("appVersion", event.appVersion).put("httpStatus", event.details.httpStatus)
            .put("durationMs", event.details.durationMs).put("nativeCode", event.details.nativeCode)
            .put("errorClass", event.errorClass).put("frame", event.frame))

    private fun uploadGap(gap: Gap): JSONObject = JSONObject()
        .put("eventId", gap.id).put("occurredAt", iso(gap.recordedAt)).put("action", "kiosk.diagnostic_gap")
        .put("status", KioskDiagnosticContract.statusOf("KIOSK_DIAGNOSTIC_GAP"))
        .put("correlationId", JSONObject.NULL)
        .put("context", JSONObject().put("errorCode", "KIOSK_DIAGNOSTIC_GAP").put("platform", "android")
            .put("appVersion", appVersion).put("droppedCount", gap.count)
            .put("gapFrom", iso(gap.from)).put("gapTo", iso(gap.to)).put("gapReason", gap.reason))

    private fun loaded(): State {
        state?.let { return it }
        val time = now()
        val restored = try { storage.read()?.let(::decode) ?: State(newId()) }
            catch (_: Throwable) { State(newId()).also { addGap(it, it.pairingId, "journal_unreadable", 1, time, time) } }
        state = restored
        knownPairingId = restored.pairingId
        rotate(restored)
        save(restored)
        return restored
    }

    private fun save(state: State): Boolean = try {
        storage.write(encode(state))
        storageFailed = false
        true
    } catch (_: Exception) { storageFailed = true; false }

    private fun encode(state: State): ByteArray = JSONObject().put("version", 1)
        .put("pairingId", state.pairingId)
        .put("events", JSONArray(state.events.map { JSONObject().put("id", it.id).put("at", it.at)
            .put("pairingId", it.pairingId).put("action", it.action).put("code", it.code)
            .put("correlationId", it.correlationId).put("httpStatus", it.details.httpStatus)
            .put("durationMs", it.details.durationMs).put("nativeCode", it.details.nativeCode)
            .put("appVersion", it.appVersion).put("errorClass", it.errorClass).put("frame", it.frame)
            .put("rejected", it.rejected) }))
        .put("gaps", JSONArray(state.gaps.map { JSONObject().put("id", it.id).put("pairingId", it.pairingId)
            .put("reason", it.reason).put("count", it.count).put("from", it.from).put("to", it.to)
            .put("recordedAt", it.recordedAt).put("sent", it.sent).put("rejected", it.rejected) }))
        .put("faults", JSONArray(state.faults.map { JSONObject().put("source", it.source.name)
            .put("code", it.code).put("at", it.at).put("correlationId", it.correlationId) }))
        .toString().toByteArray(Charsets.UTF_8)

    /** Rebuilds every field through the contract, so a damaged or edited file cannot add free text. */
    private fun decode(bytes: ByteArray): State {
        val json = JSONObject(String(bytes, Charsets.UTF_8))
        require((json.opt("version") as? Number)?.toInt() == 1)
        val events = json.getJSONArray("events")
        val gaps = json.getJSONArray("gaps")
        val time = now()
        val result = State(KioskDiagnosticContract.safeId(json.opt("pairingId")) ?: newId())
        for (index in 0 until events.length()) {
            val event = restoreEvent(events.optJSONObject(index))
            if (event != null) result.events += event
            else addGap(result, result.pairingId, "journal_invalid_event", 1, time, time)
        }
        for (index in 0 until gaps.length()) {
            val gap = restoreGap(gaps.optJSONObject(index))
            if (gap != null) result.gaps += gap
            else addGap(result, result.pairingId, "journal_invalid_gap", 1, time, time)
        }
        json.optJSONArray("faults")?.let { faults ->
            for (index in 0 until faults.length()) restoreFault(faults.optJSONObject(index))?.let { result.faults += it }
        }
        return result
    }

    private fun JSONObject.long(key: String): Long? = (opt(key) as? Number)?.toLong()
    private fun JSONObject.time(key: String): Long? = long(key)?.takeIf { it in 1..MAX_TIME }

    private fun restoreEvent(item: JSONObject?): Event? {
        if (item == null) return null
        return Event(KioskDiagnosticContract.safeId(item.opt("id")) ?: return null, item.time("at") ?: return null,
            KioskDiagnosticContract.safeId(item.opt("pairingId")) ?: return null,
            (item.opt("action") as? String)?.takeIf { it in KioskDiagnosticContract.ACTIONS } ?: return null,
            (item.opt("code") as? String)?.takeIf { it in KioskDiagnosticContract.CODES } ?: return null,
            KioskDiagnosticContract.safeId(item.opt("correlationId")),
            sanitized(KioskFaultDetails(item.long("httpStatus")?.toInt(), item.long("durationMs"),
                item.long("nativeCode")?.toInt())),
            KioskDiagnosticContract.safeVersion(item.opt("appVersion")) ?: appVersion,
            KioskDiagnosticContract.safeErrorClass(item.opt("errorClass")),
            KioskDiagnosticContract.safeFrame(item.opt("frame")), restoreRejected(item))
    }

    private fun restoreGap(item: JSONObject?): Gap? {
        if (item == null) return null
        return Gap(KioskDiagnosticContract.safeId(item.opt("id")) ?: return null,
            KioskDiagnosticContract.safeId(item.opt("pairingId")) ?: return null,
            KioskDiagnosticContract.safeReason(item.opt("reason")) ?: return null,
            item.long("count")?.takeIf { it in 1..1_000_000 }?.toInt() ?: return null,
            item.time("from") ?: return null, item.time("to") ?: return null,
            item.time("recordedAt") ?: return null, item.opt("sent") == true, restoreRejected(item))
    }

    private fun restoreFault(item: JSONObject?): Fault? {
        if (item == null) return null
        return Fault(KioskFaultSource.entries.firstOrNull { it.name == item.opt("source") } ?: return null,
            (item.opt("code") as? String)?.takeIf { it in KioskDiagnosticContract.CODES } ?: return null,
            item.time("at") ?: return null, KioskDiagnosticContract.safeId(item.opt("correlationId")) ?: return null)
    }

    private fun restoreRejected(item: JSONObject): String? =
        if (item.has("rejected")) KioskDiagnosticContract.safeReason(item.opt("rejected")) ?: "server_rejected" else null

    companion object {
        const val MAX_EVENTS = 500
        const val MAX_GAPS = 100
        const val MAX_AGE_MS = 30L * 24 * 60 * 60 * 1000
        const val REPEAT_MS = 10L * 60 * 1000
        private const val MAX_TIME = 253_402_300_799_999L
        private val ISO = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.ROOT)
            .withZone(ZoneOffset.UTC)
    }
}
