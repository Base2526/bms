package com.jachoei.bms.kiosk

import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import kotlin.math.roundToLong
import javax.net.ssl.SSLException

/** Branch-bound native guest contract. Only submit carries the native device credential;
 *  the guest UI never receives a POS session or a JavaScript bridge. */
class RestaurantKioskApi(private val transport: KioskTransport,
                         private val deviceCredential: String? = null) {
    private val uuid = Regex("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")
    private val proposalStates = setOf("PENDING", "ACCEPTED", "REJECTED", "EXPIRED")
    private val paymentStates = setOf("NOT_AVAILABLE", "COUNTER_ONLY", "READY", "PAID", "UNAVAILABLE")
    private val pickupStates = setOf("PREPARING", "READY", "COLLECTED", "CANCELLED")
    data class Size(val name: String, val available: Boolean)
    data class MenuItem(val sku: String, val name: String, val category: String?, val price: Double,
        val imageUrl: String?, val sellable: Boolean, val availability: String, val sizes: List<Size>)
    data class Menu(val store: String, val branch: String, val readiness: String, val items: List<MenuItem>)
    data class Modifier(val code: String, val name: String, val priceDelta: Double,
        val groupCode: String, val groupName: String, val selectionType: String,
        val minSelect: Int, val maxSelect: Int?, val defaultSelected: Boolean)
    data class Detail(val sku: String, val name: String, val size: String?, val packCode: String?,
        val unitName: String, val price: Double, val modifiers: List<Modifier>)
    data class PaymentLine(val name: String, val quantity: Int, val amount: Double)
    data class Payment(val state: String, val amountDue: Double?, val methods: List<String>,
        val pickupNumber: String?, val pickupStatus: String?, val lines: List<PaymentLine>)
    data class Submission(val id: String, val status: String, val rejectionReason: String?,
        val payment: Payment?)
    data class QuoteLine(val name: String, val size: String, val quantity: Int,
        val modifiers: List<String>, val amount: Double)
    data class ReviewQuote(val store: String, val branch: String, val serviceMode: String,
        val version: Int, val fingerprint: String, val total: Double, val lines: List<QuoteLine>)

    private fun call(url: KioskUrl, body: JSONObject? = null,
                     deviceBoundSubmit: Boolean = false): JSONObject {
        if (url.workflow != "restaurant") throw KioskApiError("INVALID_INPUT")
        val reply = try { transport.request("${url.origin}/api/bms/restaurant-kiosk/${url.publicToken}",
            if (body == null) "GET" else "POST",
            credential = if (deviceBoundSubmit) deviceCredential else null, body = body?.toString()) }
        catch (_: KioskResponseTooLargeException) { throw KioskApiError("INVALID_RESPONSE") }
        catch (_: KioskResponseInvalidEncodingException) { throw KioskApiError("INVALID_RESPONSE") }
        catch (_: SocketTimeoutException) { throw KioskApiError("TIMEOUT") }
        catch (_: UnknownHostException) { throw KioskApiError("DNS_ERROR") }
        catch (_: SSLException) { throw KioskApiError("TLS_ERROR") }
        catch (_: IOException) { throw KioskApiError("NETWORK") }
        return try { checked(reply) }
            catch (error: KioskApiError) { throw KioskApiError(error.code, reply.status) }
    }

    private fun checked(reply: HttpReply): JSONObject {
        if (reply.status == 401) throw KioskApiError("AUTHENTICATION")
        if (reply.status == 403) throw KioskApiError("PERMISSION")
        if (reply.status == 429) throw KioskApiError("RATE_LIMITED")
        if (reply.status == 408) throw KioskApiError("TIMEOUT")
        if (reply.status in 300..399) throw KioskApiError("REDIRECT")
        if (reply.status in 200..299 && reply.contentType?.substringBefore(';')?.trim()?.lowercase()
            !in setOf("application/json", "application/problem+json")) throw KioskApiError("INVALID_RESPONSE")
        val data = try { JSONObject(reply.body) } catch (_: Exception) {
            throw KioskApiError(if (reply.status >= 500) "SERVER" else "INVALID_RESPONSE")
        }
        if (reply.status >= 500) throw KioskApiError(if (data.optString("code") == "RATE_LIMIT_UNAVAILABLE")
            "REDIS_UNAVAILABLE" else "SERVER")
        if (reply.status == 410) throw KioskApiError(if (data.optString("code") in
            setOf("KIOSK_UNAVAILABLE", "DEVICE_UNAVAILABLE")) "REVOKED" else "INVALID_RESPONSE")
        if (reply.status == 409 && data.optString("code") == "KIOSK_PAUSED") throw KioskApiError("PAUSED")
        if (reply.status == 409 && data.optString("code") == "QUOTE_CHANGED") throw KioskApiError("QUOTE_CHANGED")
        // A proposal already exists for this key: not a definite rejection, keep the attempt.
        if (reply.status == 409 && data.optString("code") == "IDEMPOTENCY_MISMATCH")
            throw KioskApiError("IDEMPOTENCY_MISMATCH")
        if (reply.status !in 200..299) throw KioskApiError("INVALID_RESPONSE")
        return data
    }

    private fun JSONObject.requiredText(key: String): String =
        (opt(key) as? String)?.takeIf { it.isNotBlank() } ?: throw KioskApiError("INVALID_RESPONSE")
    private fun JSONObject.amount(key: String): Double =
        (opt(key) as? Number)?.toDouble()?.takeIf { it.isFinite() && it >= 0 }
            ?: throw KioskApiError("INVALID_RESPONSE")
    private fun JSONObject.array(key: String, cap: Int): JSONArray =
        (opt(key) as? JSONArray)?.takeIf { it.length() <= cap } ?: throw KioskApiError("INVALID_RESPONSE")
    private fun JSONObject.optionalText(key: String): String? = opt(key) as? String
    private fun JSONObject.optionalAmount(key: String): Double? =
        (opt(key) as? Number)?.toDouble()?.takeIf { it.isFinite() && it >= 0 }

    fun menu(url: KioskUrl): Menu {
        val body = call(url)
        val readiness = body.requiredText("readiness")
        if (readiness !in setOf("READY", "PAUSED")) throw KioskApiError("INVALID_RESPONSE")
        val items = body.array("items", 500)
        return Menu(body.requiredText("storeName"), body.requiredText("locationName"), readiness,
            (0 until items.length()).map { index ->
                val item = items.optJSONObject(index) ?: throw KioskApiError("INVALID_RESPONSE")
                val sizes = item.array("availableSizes", 50)
                MenuItem(item.requiredText("sku"), item.requiredText("name"), item.optionalText("category"),
                    item.amount("price"), item.optionalText("imageUrl"),
                    item.opt("sellable") as? Boolean ?: throw KioskApiError("INVALID_RESPONSE"),
                    item.requiredText("availability"), (0 until sizes.length()).map { i ->
                        val size = sizes.optJSONObject(i) ?: throw KioskApiError("INVALID_RESPONSE")
                        Size(size.requiredText("size"), size.opt("available") as? Boolean
                            ?: throw KioskApiError("INVALID_RESPONSE"))
                    })
            })
    }

    fun detail(url: KioskUrl, sku: String, size: String?): Detail {
        val body = call(url, JSONObject().put("action", "detail").put("sku", sku).put("size", size))
        val modifiers = body.array("modifiers", 100)
        return Detail(body.requiredText("sku"), body.requiredText("productName"),
            body.optionalText("size"), body.optionalText("packCode"), body.optionalText("unitName") ?: "",
            body.amount("packPrice"), (0 until modifiers.length()).map { index ->
                val m = modifiers.optJSONObject(index) ?: throw KioskApiError("INVALID_RESPONSE")
                val max = m.opt("maxSelect") as? Number
                Modifier(m.requiredText("code"), m.requiredText("name"),
                    (m.opt("priceDelta") as? Number)?.toDouble()?.takeIf { it.isFinite() }
                        ?: throw KioskApiError("INVALID_RESPONSE"),
                    m.requiredText("groupCode"), m.requiredText("groupName"),
                    m.requiredText("selectionType"), (m.opt("minSelect") as? Number)?.toInt()
                        ?: throw KioskApiError("INVALID_RESPONSE"), max?.toInt(),
                    m.opt("defaultSelected") as? Boolean ?: throw KioskApiError("INVALID_RESPONSE"))
            })
    }

    fun submit(url: KioskUrl, body: String): Submission {
        val result = call(url, JSONObject(body), deviceBoundSubmit = true)
        val id = result.requiredText("submissionId")
        val status = result.requiredText("status")
        if (!uuid.matches(id) || status !in proposalStates) throw KioskApiError("INVALID_RESPONSE")
        return Submission(id, status, null, null)
    }

    fun quote(url: KioskUrl, serviceMode: String, items: JSONArray): ReviewQuote {
        val body = call(url, JSONObject().put("action", "quote")
            .put("serviceMode", serviceMode).put("items", items))
        if ((body.opt("version") as? Number)?.toDouble() != 1.0) throw KioskApiError("INVALID_RESPONSE")
        val fingerprint = body.requiredText("fingerprint")
        if (!Regex("[0-9a-f]{64}").matches(fingerprint)) throw KioskApiError("INVALID_RESPONSE")
        val lines = body.array("lines", 20)
        if (lines.length() == 0) throw KioskApiError("INVALID_RESPONSE")
        val parsed = (0 until lines.length()).map { index ->
            val line = lines.optJSONObject(index) ?: throw KioskApiError("INVALID_RESPONSE")
            val modifiers = line.array("modifiers", 100)
            val quantityValue = (line.opt("packQty") as? Number)?.toDouble()
                ?: throw KioskApiError("INVALID_RESPONSE")
            if (quantityValue % 1.0 != 0.0 || quantityValue !in 1.0..99.0)
                throw KioskApiError("INVALID_RESPONSE")
            val quantity = quantityValue.toInt()
            QuoteLine(line.requiredText("productName"), line.optionalText("size") ?: "", quantity,
                (0 until modifiers.length()).map { i ->
                    modifiers.optJSONObject(i)?.requiredText("name") ?: throw KioskApiError("INVALID_RESPONSE")
                }, line.amount("lineAmount"))
        }
        val mode = body.requiredText("serviceMode")
        if (mode != serviceMode) throw KioskApiError("INVALID_RESPONSE")
        val total = body.amount("total")
        if (parsed.sumOf { (it.amount * 100).roundToLong() } != (total * 100).roundToLong())
            throw KioskApiError("INVALID_RESPONSE")
        return ReviewQuote(body.requiredText("storeName"), body.requiredText("locationName"),
            mode, 1, fingerprint, total, parsed)
    }

    fun status(url: KioskUrl, id: String, key: String): Submission {
        val body = call(url, JSONObject().put("action", "status").put("submissionId", id)
            .put("idempotencyKey", key))
        val pay = body.optJSONObject("payment")
        val lines = pay?.optJSONArray("lines")
        val payment = pay?.let {
            val state = it.requiredText("state")
            if (state !in paymentStates) throw KioskApiError("INVALID_RESPONSE")
            val pickupStatus = it.optionalText("pickupStatus")
            if (it.has("pickupStatus") && !it.isNull("pickupStatus") && pickupStatus !in pickupStates)
                throw KioskApiError("INVALID_RESPONSE")
            Payment(state, it.optionalAmount("amountDue"),
                (it.optJSONArray("methods") ?: JSONArray()).let { methods ->
                    (0 until methods.length()).mapNotNull { i -> methods.optString(i).takeIf(String::isNotBlank) }
                }, it.optionalText("pickupNumber"), pickupStatus,
                if (lines == null) emptyList() else (0 until minOf(lines.length(), 50)).map { i ->
                    val line = lines.optJSONObject(i) ?: throw KioskApiError("INVALID_RESPONSE")
                    PaymentLine(line.requiredText("name"), line.optInt("quantity"), line.amount("amount"))
                })
        }
        val state = body.requiredText("status")
        if (!uuid.matches(id) || state !in proposalStates) throw KioskApiError("INVALID_RESPONSE")
        return Submission(id, state, body.optionalText("rejectionReason"), payment)
    }
}
