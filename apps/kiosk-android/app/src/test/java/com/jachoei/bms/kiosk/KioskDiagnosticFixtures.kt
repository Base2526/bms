package com.jachoei.bms.kiosk

import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException

internal const val START = 1_766_448_000_000L // 2025-12-23T00:00:00Z
internal const val MINUTE = 60_000L
internal const val DAY = 24 * 60 * MINUTE

internal class MemoryStorage(var bytes: ByteArray? = null) : KioskDiagnosticStorage {
    var failWrite = false
    var failRead = false
    var writes = 0
    override fun read(): ByteArray? { if (failRead) throw IOException("read"); return bytes }
    override fun write(bytes: ByteArray) {
        if (failWrite) throw IOException("disk full")
        writes += 1
        this.bytes = bytes
    }
    override fun delete() { bytes = null }
    val text: String get() = bytes?.toString(Charsets.UTF_8) ?: ""
}

internal class Clock(var at: Long = START) : () -> Long { override fun invoke() = at }

internal class FakeTransport(var answer: (String) -> HttpReply = { HttpReply(200, accepted(it)) }) : KioskTransport {
    data class Call(val url: String, val method: String, val credential: String?, val body: String)
    val calls = mutableListOf<Call>()
    override fun request(url: String, method: String, credential: String?, body: String?): HttpReply {
        calls += Call(url, method, credential, body!!)
        return answer(body)
    }
}

internal fun eventsOf(body: String): List<JSONObject> =
    JSONObject(body).getJSONArray("events").let { list -> (0 until list.length()).map(list::getJSONObject) }
internal fun codesOf(body: String): List<String> =
    eventsOf(body).map { it.getJSONObject("context").getString("errorCode") }

internal fun reply(body: String, status: (Int) -> String, reason: String? = null): String =
    JSONObject().put("results", JSONArray(eventsOf(body).mapIndexed { index, event ->
        JSONObject().put("index", index).put("eventId", event.getString("eventId"))
            .put("status", status(index)).put("reason", reason)
    })).toString()
internal fun accepted(body: String): String = reply(body, { "accepted" })

/** Ten minutes apart, so flood control lets each one in. */
internal fun KioskDiagnosticJournal.fill(count: Int, clock: Clock) = repeat(count) {
    record(KioskFaultSource.PAGE, "KIOSK_PAGE_BLANK")
    clock.at += KioskDiagnosticJournal.REPEAT_MS
}

internal fun JSONObject.fields(): Map<String, Any> = keys().asSequence().associateWith { get(it) }
