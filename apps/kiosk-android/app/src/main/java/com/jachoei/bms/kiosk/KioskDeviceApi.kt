package com.jachoei.bms.kiosk

import org.json.JSONException
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.nio.charset.CodingErrorAction
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.net.URL
import java.util.UUID
import javax.net.ssl.SSLException

data class HttpReply(val status: Int, val body: String, val contentType: String? = "application/json",
    val retryAfter: String? = null)
class KioskResponseTooLargeException : IOException("Kiosk response exceeds limit")
class KioskResponseInvalidEncodingException : IOException("Kiosk response encoding is invalid")

fun decodeKioskResponse(bytes: ByteArray): String = try {
    Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
        .onUnmappableCharacter(CodingErrorAction.REPORT)
        .decode(ByteBuffer.wrap(bytes)).toString()
} catch (_: CharacterCodingException) { throw KioskResponseInvalidEncodingException() }

interface KioskTransport {
    @Throws(IOException::class)
    fun request(url: String, method: String, credential: String? = null, body: String? = null): HttpReply
}

class HttpsKioskTransport(private val maxResponseBytes: Int = 16_384) : KioskTransport {
    override fun request(url: String, method: String, credential: String?, body: String?): HttpReply {
        val target = URL(url)
        if (target.protocol != "https") throw IOException("HTTPS required")
        val connection = target.openConnection() as HttpURLConnection
        connection.instanceFollowRedirects = false
        connection.connectTimeout = 8000
        connection.readTimeout = 8000
        connection.requestMethod = method
        connection.setRequestProperty("Accept", "application/json")
        connection.setRequestProperty("Cache-Control", "no-store")
        if (credential != null) connection.setRequestProperty("x-kiosk-device-token", credential)
        if (body != null) {
            connection.setRequestProperty("Content-Type", "application/json")
            connection.doOutput = true
        }
        try {
            if (body != null) connection.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            val status = connection.responseCode
            val stream = if (status >= 400) connection.errorStream else connection.inputStream
            val bytes = ByteArrayOutputStream()
            stream?.use { input ->
                val buffer = ByteArray(2048)
                while (true) {
                    val count = input.read(buffer)
                    if (count < 0) break
                    if (bytes.size() + count > maxResponseBytes) throw KioskResponseTooLargeException()
                    bytes.write(buffer, 0, count)
                }
            }
            return HttpReply(status, decodeKioskResponse(bytes.toByteArray()), connection.contentType,
                connection.getHeaderField("Retry-After"))
        } finally {
            connection.disconnect()
        }
    }
}

class KioskApiError(val code: String, val httpStatus: Int? = null) : Exception(code)
data class BranchIdentity(val storeName: String, val locationName: String)
data class DeviceStatus(val pinConfigured: Boolean, val pinVersion: String, val branch: BranchIdentity)

class KioskDeviceApi(private val transport: KioskTransport) {
    private fun get(origin: String, path: String, credential: String? = null): HttpReply =
        try { transport.request("$origin$path", "GET", credential) }
        catch (_: KioskResponseTooLargeException) { throw KioskApiError("INVALID_RESPONSE") }
        catch (_: KioskResponseInvalidEncodingException) { throw KioskApiError("INVALID_RESPONSE") }
        catch (_: SocketTimeoutException) { throw KioskApiError("TIMEOUT") }
        catch (_: UnknownHostException) { throw KioskApiError("DNS_ERROR") }
        catch (_: SSLException) { throw KioskApiError("TLS_ERROR") }
        catch (_: IOException) { throw KioskApiError("NETWORK") }

    private fun post(url: KioskUrl, credential: String, body: JSONObject): HttpReply =
        try { transport.request("${url.origin}/api/bms/${url.apiStem}-device", "POST", credential, body.toString()) }
        catch (_: KioskResponseTooLargeException) { throw KioskApiError("INVALID_RESPONSE") }
        catch (_: KioskResponseInvalidEncodingException) { throw KioskApiError("INVALID_RESPONSE") }
        catch (_: SocketTimeoutException) { throw KioskApiError("TIMEOUT") }
        catch (_: UnknownHostException) { throw KioskApiError("DNS_ERROR") }
        catch (_: SSLException) { throw KioskApiError("TLS_ERROR") }
        catch (_: IOException) { throw KioskApiError("NETWORK") }

    private fun content(reply: HttpReply, action: String, identityUnavailableCode: String? = null): JSONObject =
        try { checked(reply, action, identityUnavailableCode) }
        catch (error: KioskApiError) { throw KioskApiError(error.code, reply.status) }

    private fun checked(reply: HttpReply, action: String, identityUnavailableCode: String?): JSONObject {
        if (reply.status in 300..399) throw KioskApiError("REDIRECT")
        if (reply.status == 401) throw KioskApiError(if (action == "identity") "AUTHENTICATION" else "REVOKED")
        if (reply.status == 429) throw KioskApiError("RATE_LIMITED")
        if (reply.status == 408) throw KioskApiError("TIMEOUT")
        if (reply.status in 200..299 && reply.contentType?.substringBefore(';')?.trim()?.lowercase()
            !in setOf("application/json", "application/problem+json")) throw KioskApiError("INVALID_RESPONSE")
        val data = try { JSONObject(reply.body) } catch (_: JSONException) {
            throw KioskApiError(if (reply.status >= 500) "SERVER" else "INVALID_RESPONSE")
        }
        if (reply.status >= 500) throw KioskApiError(
            if (data.optString("code") == "RATE_LIMIT_UNAVAILABLE") "REDIS_UNAVAILABLE" else "SERVER")
        if (reply.status !in 200..299) {
            val code = data.optString("code")
            if (reply.status == 410 && action == "identity") {
                if (code == identityUnavailableCode)
                    throw KioskApiError("URL_UNAVAILABLE")
                throw KioskApiError("INVALID_RESPONSE")
            }
            if (action == "bind" && reply.status in setOf(409, 410)
                && code in setOf("WRONG_BRANCH", "PIN_CHANGED", "NO_PIN", "URL_UNAVAILABLE"))
                throw KioskApiError(code)
            if (action == "pin" && reply.status == 423 && data.optString("status") == "LOCKED")
                throw KioskApiError("LOCKED")
            if (action == "pin" && reply.status == 403) when (data.optString("status")) {
                "NO_PIN" -> throw KioskApiError("NO_PIN")
                "INVALID" -> throw KioskApiError("INVALID_PIN")
            }
            if (reply.status == 403) throw KioskApiError("PERMISSION")
            if (action == "bind" && reply.status == 409) throw KioskApiError("BINDING")
            throw KioskApiError("INVALID_RESPONSE")
        }
        return data
    }

    private fun branch(data: JSONObject): BranchIdentity {
        if (data.opt("storeName") !is String || data.opt("locationName") !is String)
            throw KioskApiError("INVALID_RESPONSE")
        val store = data.getString("storeName")
        val location = data.getString("locationName")
        if (store.isBlank() || location.isBlank()) throw KioskApiError("INVALID_RESPONSE")
        return BranchIdentity(store, location)
    }

    private fun version(data: JSONObject): String {
        val value = data.optString("pinVersion")
        try { UUID.fromString(value) } catch (_: IllegalArgumentException) {
            throw KioskApiError("INVALID_RESPONSE")
        }
        if (!Regex("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}").matches(value))
            throw KioskApiError("INVALID_RESPONSE")
        return value.lowercase()
    }

    fun publicIdentity(url: KioskUrl): BranchIdentity = branch(content(
        get(url.origin, "/api/bms/${url.apiStem}/${url.publicToken}?identity=1"), "identity",
        if (url.apiStem == "retail-kiosk") "UNAVAILABLE" else "KIOSK_UNAVAILABLE"))

    fun status(url: KioskUrl, credential: String): DeviceStatus {
        val data = content(get(url.origin, "/api/bms/${url.apiStem}-device", credential), "status")
        if (!data.has("pinConfigured") || data.opt("pinConfigured") !is Boolean)
            throw KioskApiError("INVALID_RESPONSE")
        return DeviceStatus(data.getBoolean("pinConfigured"), version(data), branch(data))
    }

    fun bind(url: KioskUrl, credential: String, pinVersion: String): BranchIdentity =
        branch(content(post(url, credential, JSONObject()
            .put("action", "bind").put("publicToken", url.publicToken)
            .put("pinVersion", pinVersion)), "bind"))

    fun verifyPin(url: KioskUrl, credential: String, pin: String): String {
        val data = content(post(url, credential, JSONObject()
            .put("action", "verifyPin").put("pin", pin)), "pin")
        if (data.optString("status") != "OK") throw KioskApiError("INVALID_RESPONSE")
        return version(data)
    }
}
