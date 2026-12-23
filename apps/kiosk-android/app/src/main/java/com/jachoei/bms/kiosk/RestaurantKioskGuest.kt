package com.jachoei.bms.kiosk

import android.content.Context
import android.app.AlertDialog
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.text.TextWatcher
import android.text.Editable
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.text.NumberFormat
import java.util.Locale
import java.util.UUID
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/** Android customer UI for the restaurant public API. The server owns prices, stock, orders and payment. */
class RestaurantKioskGuest(
    private val context: Context,
    private val url: KioskUrl,
    private val worker: ExecutorService,
    private val attempts: KioskAttemptStore,
    private val onStaff: () -> Unit,
    private val onRevoked: () -> Unit,
    private val api: RestaurantKioskApi = RestaurantKioskApi(HttpsKioskTransport(1_048_576)),
    private val diagnostics: KioskFaultLog = NoKioskFaultLog,
) {
    private val handler = Handler(Looper.getMainLooper())
    private val imageWorker = Executors.newFixedThreadPool(2)
    private val red = Color.rgb(200, 16, 46)
    private val ink = Color.rgb(36, 29, 32)
    private val muted = Color.rgb(109, 97, 101)
    private val border = Color.rgb(230, 218, 220)
    private val bg = Color.rgb(252, 249, 248)
    val view = FrameLayout(context).apply { setBackgroundColor(bg) }
    fun language(): String = lang
    private var active = false
    private var epoch = 0L
    private var busy = false
    private var lang = "th"
    private var screen = "MENU"
    private var menu: RestaurantKioskApi.Menu? = null
    private var menuError: String? = null
    private var statusError: String? = null
    private var notice: String? = null
    private var mode: String? = null
    private var category: String? = null
    private var query = ""
    private var displayCount = 24
    private var selected: RestaurantKioskApi.Detail? = null
    private var selectedItem: RestaurantKioskApi.MenuItem? = null
    private var selectedCodes = mutableSetOf<String>()
    private var qty = 1
    private var kitchenNote = ""
    private var editIndex: Int? = null
    private val cart = mutableListOf<CartLine>()
    private var attempt: KioskAttemptStore.Attempt? = null
    private var submission: RestaurantKioskApi.Submission? = null
    private var reviewQuote: RestaurantKioskApi.ReviewQuote? = null
    private var reviewSignature: String? = null
    private var reviewCheckedAt = 0L
    private var reviewError: String? = null
    private var reviewBusy = false
    private var readinessUpdatedAt = 0L
    private var stateLabel: TextView? = null
    private val menuPoll = object : Runnable {
        override fun run() {
            if (!active) return
            refreshMenu()
            handler.postDelayed(this, 10_000)
        }
    }
    private val statusPoll = object : Runnable {
        override fun run() {
            if (!active) return
            if (attempt?.submissionId != null) refreshStatus()
            handler.postDelayed(this, 5_000)
        }
    }
    private val idleReset = object : Runnable {
        override fun run() = onIdleTimeout()
    }
    /** Visible to instrumentation so the privacy transition can be checked without waiting two minutes. */
    internal fun onIdleTimeout() {
        if (!active) return
        if (busy) {
            handler.postDelayed(idleReset, 10_000)
        } else if (attempt != null) {
            // Keep the encrypted retry payload, but never leave a previous
            // customer's request code, payment or queue visible unattended.
            screen = "PRIVACY"; notice = null; render()
        } else {
            cart.clear(); mode = null; category = null; query = ""; selected = null
            reviewQuote = null; reviewSignature = null
            kitchenNote = ""; lang = "th"; screen = "MENU"; render()
        }
    }
    data class CartLine(val detail: RestaurantKioskApi.Detail, var quantity: Int,
        val codes: Set<String>, val note: String) {
        fun estimate() = (detail.price + detail.modifiers.filter { it.code in codes }
            .sumOf { it.priceDelta }) * quantity
    }

    fun start() {
        active = true
        attempt = attempts.read(url.value)
        diagnostics.recovered(KioskFaultSource.ORDER_STORAGE)
        if (attempt == null) diagnostics.close(KioskFaultSource.ORDER)
        else if (attempt?.submissionId == null)
            diagnostics.record(KioskFaultSource.ORDER, "KIOSK_SUBMISSION_UNKNOWN")
        if (attempt != null) screen = if (attempt?.submissionId == null) "UNCERTAIN" else "STATUS"
        render()
        menuPoll.run()
        statusPoll.run()
        onInteraction()
    }

    /** Idle hides submitted details without discarding the frozen retry payload. */
    fun onInteraction() {
        if (!active) return
        handler.removeCallbacks(idleReset)
        handler.postDelayed(idleReset, 120_000)
    }

    fun stop() {
        active = false
        epoch++
        handler.removeCallbacks(menuPoll)
        handler.removeCallbacks(statusPoll)
        handler.removeCallbacks(idleReset)
        imageWorker.shutdownNow()
        view.removeAllViews()
    }

    private fun dp(value: Int) = (value * context.resources.displayMetrics.density + 0.5f).toInt()
    private fun t(th: String, en: String) = if (lang == "th") th else en
    private fun money(value: Double) = "฿" + NumberFormat.getNumberInstance(
        if (lang == "th") Locale.forLanguageTag("th-TH") else Locale.US).apply {
        minimumFractionDigits = 2; maximumFractionDigits = 2
    }.format(value)
    private fun shape(color: Int = Color.WHITE): GradientDrawable = GradientDrawable().apply {
        setColor(color); cornerRadius = dp(16).toFloat(); setStroke(dp(1), border)
    }
    private fun text(value: String, size: Float = 16f, bold: Boolean = false): TextView = TextView(context).apply {
        this.text = value; textSize = size; setTextColor(ink)
        if (bold) setTypeface(typeface, Typeface.BOLD)
        setPadding(0, dp(4), 0, dp(4))
    }
    private fun action(value: String, primary: Boolean = false, click: () -> Unit): Button = Button(context).apply {
        text = value; isAllCaps = false; textSize = 16f
        setTextColor(if (primary) Color.WHITE else ink)
        background = shape(if (primary) red else Color.WHITE)
        minHeight = dp(52); minimumHeight = dp(52)
        setPadding(dp(12), dp(6), dp(12), dp(6))
        setOnClickListener { click() }
    }
    private fun column(): LinearLayout = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
    private fun add(parent: LinearLayout, child: View, top: Int = 0, bottom: Int = 10) {
        parent.addView(child, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(top); bottomMargin = dp(bottom) })
    }
    private fun row(vararg children: View): LinearLayout = LinearLayout(context).apply {
        orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
        children.forEach { child ->
            addView(child, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
                .apply { marginEnd = dp(6) })
        }
    }
    private fun panel(parent: LinearLayout, child: LinearLayout) {
        child.setPadding(dp(16), dp(16), dp(16), dp(10)); child.background = shape()
        add(parent, child, bottom = 14)
    }
    private fun errorText(code: String): String = when (code) {
        "DNS_ERROR", "NETWORK" -> t("เชื่อมต่อเครือข่ายไม่ได้ ตรวจ Wi-Fi แล้วลองใหม่", "No network connection. Check Wi-Fi and retry.")
        "TLS_ERROR" -> t("ตรวจความปลอดภัยของการเชื่อมต่อไม่ผ่าน กรุณาเรียกพนักงาน", "Secure connection failed. Please ask staff.")
        "TIMEOUT" -> t("เซิร์ฟเวอร์ตอบช้า ลองตรวจอีกครั้ง", "The server is slow. Please retry.")
        "RATE_LIMITED" -> t("มีคำขอมากเกินไป กรุณารอสักครู่แล้วลองใหม่", "Too many requests. Please wait and retry.")
        "AUTHENTICATION" -> t("ระบบขอการยืนยันตัวตนที่จอลูกค้าไม่มี กรุณาเรียกพนักงาน", "The screen was asked to sign in. Please ask staff.")
        "PERMISSION" -> t("ระบบไม่อนุญาตคำขอจากจอนี้ กรุณาเรียกพนักงาน", "This screen was denied access. Please ask staff.")
        "PAUSED" -> t("ร้านยังไม่พร้อมรับคำขอ กรุณารอหรือเรียกพนักงาน", "Ordering is paused. Please wait or ask staff.")
        "QUOTE_CHANGED" -> t("ราคา หรือรายการเปลี่ยน กรุณาตรวจยอดจากระบบอีกครั้ง", "An item or price changed. Refresh the server quote.")
        "REJECTED" -> t("รายการไม่พร้อมขายหรือราคาเปลี่ยน ตรวจเมนูและตะกร้าอีกครั้ง", "An item or price changed. Review the menu and cart.")
        "SERVER", "REDIS_UNAVAILABLE" -> t("ระบบร้านขัดข้องชั่วคราว กรุณาลองอีกครั้งหรือเรียกพนักงาน", "The store system is unavailable. Retry or ask staff.")
        else -> t("ตรวจข้อมูลไม่ได้ กรุณาลองอีกครั้งหรือเรียกพนักงาน", "Could not check the information. Retry or ask staff.")
    }
    private fun showHelp() {
        AlertDialog.Builder(context)
            .setTitle(t("ต้องการความช่วยเหลือ", "Need help?"))
            .setMessage(if (screen == "PRIVACY") t(
                "ข้อมูลคำขอก่อนหน้าถูกซ่อนแล้ว กรุณาเรียกพนักงานเพื่อตรวจ POS ก่อนเปิดจอให้ลูกค้าคนถัดไป",
                "Previous request details are hidden. Ask staff to check POS before opening the next customer screen.")
                else t("กรุณาเรียกพนักงานที่เคาน์เตอร์ หากส่งคำขอแล้ว ให้แจ้งรหัสคำขอที่แสดงบนจอนี้",
                    "Please ask staff at the counter. If you sent a request, show the request code on this screen."))
            .setNegativeButton(t("ปิด", "Close"), null)
            .setPositiveButton(t("พนักงานดูแลเครื่อง", "Staff device controls")) { _, _ -> onStaff() }
            .show()
    }
    private fun <T> task(work: () -> T, done: (T) -> Unit, fail: (String) -> Unit,
                         source: KioskFaultSource? = null) {
        val ticket = epoch
        worker.execute {
            try {
                val value = work()
                handler.post { if (active && ticket == epoch) {
                    source?.let { diagnostics.recovered(it) }
                    done(value)
                } }
            } catch (error: KioskApiError) {
                handler.post { if (active && ticket == epoch) {
                    // On this public route REVOKED means the kiosk URL is off, not the device credential.
                    source?.let { diagnostics.recordApiError(it, if (error.code == "REVOKED")
                        KioskApiError("URL_UNAVAILABLE", error.httpStatus) else error) }
                    if (error.code == "REVOKED") onRevoked() else fail(error.code)
                } }
            } catch (_: Exception) {
                handler.post { if (active && ticket == epoch) fail("SERVER") }
            }
        }
    }

    private fun refreshMenu() {
        task({ api.menu(url) }, { current ->
            val changed = menu != current || menuError != null
            menu = current; menuError = null; readinessUpdatedAt = System.currentTimeMillis()
            if (changed && (screen == "MENU" || screen == "CART")) render()
            else updateHeaderState()
        }, { code ->
            val changed = menuError != code
            menuError = code
            if (changed && (screen == "MENU" || screen == "CART")) render()
            else updateHeaderState()
        }, KioskFaultSource.MENU)
    }
    /** Notes only that the result of this saved attempt is unknown; the request itself is untouched. */
    private fun sendOrder(body: String): RestaurantKioskApi.Submission {
        try {
            val result = api.submit(url, body)
            diagnostics.recovered(KioskFaultSource.ORDER)
            return result
        } catch (error: Exception) {
            if (error is KioskApiError && isDefiniteKioskSubmitRejection(error.code))
                diagnostics.recovered(KioskFaultSource.ORDER)
            else diagnostics.record(KioskFaultSource.ORDER, "KIOSK_SUBMISSION_UNKNOWN")
            throw error
        }
    }
    private fun attemptStorageFailed() = diagnostics.record(KioskFaultSource.ORDER_STORAGE, "KIOSK_STORAGE")
    private fun refreshStatus() {
        val pending = attempt ?: return
        val id = pending.submissionId ?: return
        task({ api.status(url, id, pending.key) }, { current ->
            val changed = submission != current || statusError != null
            submission = current; statusError = null
            if (screen == "STATUS" && changed) render()
        }, { code ->
            val changed = statusError != code
            statusError = code; if (screen == "STATUS" && changed) render()
        })
    }

    private fun resetForNextCustomer() {
        if (attempt?.submissionId == null && attempt != null) return
        epoch++ // Ignore a status response for the previous customer.
        attempts.clear(); attempt = null; submission = null; statusError = null
        cart.clear(); mode = null; category = null; query = ""; selected = null
        reviewQuote = null; reviewSignature = null
        screen = "MENU"; render(); refreshMenu()
    }

    private fun cartItems(): org.json.JSONArray = org.json.JSONArray().apply {
        cart.forEach { line -> put(org.json.JSONObject().put("sku", line.detail.sku)
            .put("size", line.detail.size).put("packCode", line.detail.packCode)
            .put("packQty", line.quantity).put("modifierCodes", org.json.JSONArray(line.codes.sorted()))
            .put("kitchenNote", line.note)) }
    }

    private fun cartSignature(): String = "$mode:${cartItems()}"

    private fun refreshReviewQuote() {
        val selectedMode = mode ?: return
        if (cart.isEmpty() || reviewBusy || attempt != null) return
        val items = cartItems()
        val signature = cartSignature()
        reviewQuote = null; reviewSignature = null; reviewError = null
        reviewBusy = true; render()
        task({ api.quote(url, selectedMode, items) }, { quote ->
            reviewBusy = false
            if (screen == "CART" && signature == cartSignature()) {
                reviewQuote = quote; reviewSignature = signature
                reviewCheckedAt = System.currentTimeMillis(); reviewError = null; render()
            } else if (screen == "CART" && cart.isNotEmpty()) refreshReviewQuote()
        }, { code ->
            reviewBusy = false
            if (screen == "CART" && signature == cartSignature()) {
                reviewError = code; render()
            } else if (screen == "CART" && cart.isNotEmpty()) refreshReviewQuote()
        })
    }

    private fun cartChanged() {
        reviewQuote = null; reviewSignature = null; reviewCheckedAt = 0L
        if (screen == "CART" && cart.isNotEmpty() && !reviewBusy) refreshReviewQuote()
        else render()
    }
    private fun submit() {
        if (busy || menuError != null || menu?.readiness != "READY" ||
            System.currentTimeMillis() - readinessUpdatedAt > 20_000 || cart.isEmpty() || mode == null) return
        val quote = reviewQuote
        if (quote == null || reviewSignature != cartSignature() ||
            System.currentTimeMillis() - reviewCheckedAt > 30_000) {
            refreshReviewQuote(); return
        }
        val current = attempt ?: run {
            val key = UUID.randomUUID().toString()
            val body = org.json.JSONObject().put("action", "submit").put("serviceMode", mode)
                .put("idempotencyKey", key).put("quoteVersion", quote.version)
                .put("quoteFingerprint", quote.fingerprint)
                .put("items", cartItems()).toString()
            KioskAttemptStore.Attempt(url.value, body, key, null).also {
                try { attempts.write(it); attempt = it; diagnostics.recovered(KioskFaultSource.ORDER_STORAGE) }
                catch (_: KioskConfigError) {
                    attemptStorageFailed()
                    notice = t("บันทึกคำขอเพื่อป้องกันส่งซ้ำไม่ได้ กรุณาเรียกพนักงาน", "Cannot safely save the request. Please ask staff.")
                    render(); return
                }
            }
        }
        busy = true; notice = t("กำลังส่งคำขอ…", "Sending request…"); render()
        task({ sendOrder(current.body) }, { result ->
            val saved = current.copy(submissionId = result.id)
            try { attempts.write(saved) } catch (_: KioskConfigError) {
                attemptStorageFailed()
                notice = t("บันทึกสถานะบนเครื่องไม่ได้ กรุณาแจ้งรหัสคำขอให้พนักงาน", "Cannot save the status on this device. Show the request code to staff.")
            }
            attempt = saved; submission = result
            cart.clear(); busy = false; screen = "STATUS"; render(); refreshStatus()
        }, { code ->
            busy = false
            if (isDefiniteKioskSubmitRejection(code)) {
                // A definite server rejection did not create a proposal; the cart stays editable.
                attempts.clear(); attempt = null
                if (code == "PAUSED") menu = menu?.copy(readiness = "PAUSED")
                notice = errorText(code); screen = "CART"
                reviewQuote = null; reviewSignature = null
            } else {
                // A timeout, 5xx or lost response is uncertain. The exact body and key remain encrypted.
                notice = errorText(code); screen = "UNCERTAIN"
            }
            render()
        })
    }
    private fun retryUncertain() {
        val saved = attempt ?: return
        if (busy) return
        busy = true; render()
        task({ if (saved.submissionId != null) api.status(url, saved.submissionId, saved.key)
            else sendOrder(saved.body) }, { result ->
            val withId = saved.copy(submissionId = result.id)
            notice = null
            try { attempts.write(withId) } catch (_: KioskConfigError) {
                attemptStorageFailed()
                notice = t("บันทึกสถานะบนเครื่องไม่ได้ กรุณาแจ้งรหัสคำขอให้พนักงาน", "Cannot save the status on this device. Show the request code to staff.")
            }
            attempt = withId; submission = result
            cart.clear(); busy = false; screen = "STATUS"; render(); refreshStatus()
        }, { code ->
            busy = false
            if (isDefiniteKioskSubmitRejection(code)) {
                // Only an explicit rejection clears the frozen attempt; after process death, staff review remains required.
                attempts.clear(); attempt = null; screen = "CART"
            }
            notice = errorText(code); render()
        })
    }

    private fun openItem(item: RestaurantKioskApi.MenuItem, size: String? = null,
        editing: Int? = null, draft: CartLine? = null) {
        if (busy || attempt != null || !item.sellable) return
        busy = true; notice = null; render()
        val chosenSize = size ?: item.sizes.firstOrNull { it.available }?.name
        task({ api.detail(url, item.sku, chosenSize) }, { detail ->
            busy = false; notice = null; selected = detail; selectedItem = item; editIndex = editing
            val previous = draft ?: editing?.let { cart.getOrNull(it) }
            selectedCodes = (previous?.codes?.filter { code -> detail.modifiers.any { it.code == code } }?.toSet()
                ?: detail.modifiers.filter { it.defaultSelected }.map { it.code }.toSet()).toMutableSet()
            qty = previous?.quantity ?: 1; kitchenNote = previous?.note ?: ""
            screen = "DETAIL"; render()
        }, { code -> busy = false; notice = errorText(code); render() })
    }
    private fun toggle(modifier: RestaurantKioskApi.Modifier) {
        if (!selectedCodes.add(modifier.code)) selectedCodes.remove(modifier.code)
        else if (modifier.selectionType == "SINGLE") selected?.modifiers?.filter {
            it.groupCode == modifier.groupCode && it.code != modifier.code
        }?.forEach { selectedCodes.remove(it.code) }
        else if (modifier.maxSelect != null && selected?.modifiers?.count {
            it.groupCode == modifier.groupCode && it.code in selectedCodes
        } ?: 0 > modifier.maxSelect) selectedCodes.remove(modifier.code)
        render()
    }
    private fun unmetGroups(): List<String> = selected?.modifiers.orEmpty().groupBy { it.groupCode }
        .values.filter { group -> group.count { it.code in selectedCodes } < group[0].minSelect }
        .map { it[0].groupName }
    private fun saveDetail() {
        val detail = selected ?: return
        if (unmetGroups().isNotEmpty() || qty !in 1..99) return
        val line = CartLine(detail, qty, selectedCodes.toSet(), kitchenNote.take(300))
        val at = editIndex
        if (at == null && cart.size >= 20) {
            notice = t("หนึ่งคำขอเพิ่มได้ไม่เกิน 20 รายการ", "Up to 20 lines per request."); render(); return
        }
        if (at != null && at in cart.indices) cart[at] = line else cart.add(line)
        selected = null; editIndex = null; screen = "MENU"; cartChanged()
    }

    private fun render() {
        if (!active) return
        menuListHost = null
        view.removeAllViews()
        val outer = column()
        val header = column().apply {
            setPadding(dp(18), dp(12), dp(18), dp(8)); setBackgroundColor(Color.WHITE)
            add(this, text("BMS ORDER", 22f, true), bottom = 0)
            val identity = menu?.let { "${it.store} · ${it.branch}" } ?: "BMS Kiosk"
            add(this, text(identity, 15f), bottom = 2)
            val state = text("", 15f, true).also { stateLabel = it }
            updateHeaderState()
            add(this, state, bottom = 4)
            add(this, row(action(if (lang == "th") "EN" else "ไทย") {
                lang = if (lang == "th") "en" else "th"; render()
            }, action(t("ช่วยเหลือ", "Help")) { showHelp() }), bottom = 0)
        }
        outer.addView(header)
        val scroll = ScrollView(context).apply { isFillViewport = true }
        val body = column().apply { setPadding(dp(16), dp(16), dp(16), dp(26)) }
        when (screen) {
            "DETAIL" -> detailContent(body)
            "CART" -> cartContent(body)
            "STATUS" -> statusContent(body)
            "UNCERTAIN" -> uncertainContent(body)
            "PRIVACY" -> privacyContent(body)
            else -> menuContent(body)
        }
        scroll.addView(body)
        outer.addView(scroll, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        if (screen == "MENU" && cart.isNotEmpty()) {
            val bar = action(t("ตะกร้า ${cart.sumOf { it.quantity }} ชิ้น · ${money(cart.sumOf { it.estimate() })}",
                "Cart ${cart.sumOf { it.quantity }} items · ${money(cart.sumOf { it.estimate() })}"), true) {
                screen = "CART"; refreshReviewQuote()
            }
            outer.addView(bar, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(60)))
        }
        view.addView(outer, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT))
    }
    private fun updateHeaderState() {
        stateLabel?.text = when {
            screen == "PRIVACY" -> t("รอพนักงาน", "Waiting for staff")
            menuError != null -> t("เชื่อมต่อไม่ได้", "Connection unavailable")
            menu == null -> t("กำลังโหลด", "Loading")
            menu?.readiness == "READY" -> t("พร้อมสั่ง", "Ready to order")
            else -> t("ร้านยังไม่พร้อม", "Ordering paused")
        }
    }

    private fun commonNotice(parent: LinearLayout) {
        notice?.let { add(parent, text(it).apply { setTextColor(red) }, bottom = 12) }
    }
    private fun privacyContent(parent: LinearLayout) {
        add(parent, text(t("จอพัก · กรุณาเรียกพนักงาน", "Screen paused · ask staff"), 23f, true))
        add(parent, text(t("ข้อมูลคำขอก่อนหน้าถูกซ่อนเพื่อความเป็นส่วนตัว พนักงานต้องตรวจคำขอใน POS และใช้ PIN ดูแลจอก่อนเริ่มลูกค้าคนถัดไป",
            "Previous request details are hidden for privacy. Staff must check POS and use the device PIN before the next customer.")))
        add(parent, action(t("เรียกพนักงาน", "Ask staff")) { onStaff() })
    }
    private fun menuContent(parent: LinearLayout) {
        commonNotice(parent)
        if (menuError != null || menu == null) {
            add(parent, text(if (menu == null && menuError == null) t("กำลังโหลดเมนู…", "Loading menu…")
                else errorText(menuError ?: "SERVER"), 19f, true))
            add(parent, action(t("ลองอีกครั้ง", "Retry"), true) { refreshMenu() })
            add(parent, action(t("เรียกพนักงาน", "Ask staff")) { showHelp() })
            return
        }
        if (menu?.readiness != "READY") {
            add(parent, text(t("ร้านยังไม่พร้อมรับคำขอ กรุณารอหรือเรียกพนักงาน", "Ordering is paused. Please wait or ask staff."), 18f, true))
            add(parent, action(t("ตรวจสถานะอีกครั้ง", "Check again")) { refreshMenu() })
            return
        }
        add(parent, text(t("วันนี้ทานแบบไหน?", "How would you like your food?"), 20f, true))
        add(parent, row(action(t("กินในร้าน", "Dine in"), mode == "DINE_IN") {
            mode = "DINE_IN"; render()
        }, action(t("รับกลับ", "Takeaway"), mode == "TAKEAWAY") {
            mode = "TAKEAWAY"; render()
        }), bottom = 14)
        if (mode == null) add(parent, text(t("เลือกวิธีรับอาหารก่อนเพิ่มเมนู", "Choose dine in or takeaway before adding items.")).apply {
            setTextColor(muted)
        })
        if (menu?.items.isNullOrEmpty()) {
            add(parent, text(t("ยังไม่มีเมนูที่เปิดขาย กรุณาเรียกพนักงาน", "No items are available. Please ask staff.")))
            return
        }
        add(parent, text(t("เลือกเมนู", "Choose items"), 21f, true))
        val search = EditText(context).apply {
            hint = t("ค้นหาเมนู", "Search menu"); setSingleLine(true)
            inputType = InputType.TYPE_CLASS_TEXT; setText(query)
            minHeight = dp(52); background = shape(); setPadding(dp(12), 0, dp(12), 0)
            addTextChangedListener(object : TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
                override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
                    query = s?.toString() ?: ""
                    displayCount = 24
                    // Keep the IME and focus while filtering the rows below the search field.
                    updateMenuList()
                }
                override fun afterTextChanged(s: Editable?) {}
            })
        }
        add(parent, search)
        val categories = menu!!.items.mapNotNull { it.category?.takeIf(String::isNotBlank) }.distinct()
        val chips = LinearLayout(context).apply { orientation = LinearLayout.HORIZONTAL }
        val all = action(t("ทั้งหมด", "All"), category == null) { category = null; render() }
        chips.addView(all, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(52))
            .apply { marginEnd = dp(8) })
        categories.forEach { value ->
            chips.addView(action(value, category == value) { category = value; render() },
                LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(52))
                    .apply { marginEnd = dp(8) })
        }
        add(parent, HorizontalScrollView(context).apply {
            isHorizontalScrollBarEnabled = false
            addView(chips)
        })
        val list = column()
        menuListHost = list
        add(parent, list)
        updateMenuList()
    }
    private var menuListHost: LinearLayout? = null
    private fun updateMenuList() {
        val list = menuListHost ?: return
        list.removeAllViews()
        val visible = menu?.items.orEmpty().filter { (category == null || it.category == category) &&
            (query.isBlank() || it.name.contains(query, ignoreCase = true)) }
        if (visible.isEmpty()) add(list, text(t("ไม่พบเมนูในหมวดนี้", "No matching items in this category.")))
        visible.take(displayCount).forEach { item ->
            val tile = column()
            // Only same-origin, numeric public file routes are loaded. Other URLs show a neutral fallback.
            val imageFrame = FrameLayout(context)
            val image = ImageView(context).apply {
                contentDescription = t("ภาพ ${item.name}", "Image of ${item.name}")
                scaleType = ImageView.ScaleType.CENTER_CROP
                setBackgroundColor(Color.rgb(246, 241, 241))
            }
            imageFrame.addView(image, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT))
            val imageFallback = text(t("ไม่มีภาพเมนู", "Image unavailable"), 14f).apply {
                gravity = Gravity.CENTER; setTextColor(muted)
            }
            imageFrame.addView(imageFallback, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT))
            tile.addView(imageFrame, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(130)))
            loadImage(item.imageUrl, image, imageFallback)
            add(tile, text(item.name, 18f, true), bottom = 2)
            add(tile, text(if (item.sellable) money(item.price) + " · " + t("ราคาเริ่มต้น", "Starting price")
                else t("หมดชั่วคราว", "Currently unavailable")).apply { setTextColor(if (item.sellable) red else muted) })
            if (mode != null && item.sellable) add(tile, action(t("เลือกตัวเลือก", "Choose options")) { openItem(item) }, bottom = 0)
            panel(list, tile)
        }
        if (visible.size > displayCount) add(list, action(t("แสดงเมนูเพิ่มเติม", "Show more items")) {
            displayCount += 24; updateMenuList()
        })
    }
    private fun loadImage(raw: String?, target: ImageView, fallback: TextView) {
        val uri = try { raw?.let { URI(url.origin).resolve(it) } } catch (_: Exception) { null }
        if (uri == null || "${uri.scheme}://${uri.rawAuthority}" != url.origin ||
            !Regex("/api/files/[0-9]+").matches(uri.rawPath ?: "") || uri.rawQuery != null || uri.rawFragment != null) {
            target.contentDescription = t("ไม่มีภาพเมนู", "Menu image unavailable"); return
        }
        val ticket = epoch
        imageWorker.execute {
            var connection: HttpURLConnection? = null
            try {
                connection = URL(uri.toString()).openConnection() as HttpURLConnection
                connection.instanceFollowRedirects = false
                connection.connectTimeout = 5000; connection.readTimeout = 5000
                connection.setRequestProperty("Cache-Control", "no-store")
                if (connection.responseCode != 200) return@execute
                val bytes = ByteArrayOutputStream()
                connection.inputStream.use { stream ->
                    val buffer = ByteArray(4096)
                    while (true) {
                        val count = stream.read(buffer); if (count < 0) break
                        if (bytes.size() + count > 5_242_880) return@execute
                        bytes.write(buffer, 0, count)
                    }
                }
                val data = bytes.toByteArray()
                val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                BitmapFactory.decodeByteArray(data, 0, data.size, bounds)
                if (bounds.outWidth !in 1..10_000 || bounds.outHeight !in 1..10_000) return@execute
                val sample = generateSequence(1) { it * 2 }.first {
                    maxOf(bounds.outWidth / it, bounds.outHeight / it) <= 800
                }
                val bitmap = BitmapFactory.decodeByteArray(data, 0, data.size,
                    BitmapFactory.Options().apply { inSampleSize = sample })
                    ?: return@execute
                handler.post { if (active && ticket == epoch && target.isAttachedToWindow) {
                    target.setImageBitmap(bitmap); fallback.visibility = View.GONE
                } }
            } catch (_: Exception) { /* Neutral image fallback. */ }
            finally { connection?.disconnect() }
        }
    }

    private fun detailContent(parent: LinearLayout) {
        val detail = selected ?: return
        add(parent, action(t("← กลับไปเมนู", "← Back to menu")) { selected = null; screen = "MENU"; render() })
        commonNotice(parent)
        add(parent, text(detail.name, 23f, true))
        add(parent, text(money(detail.price) + " · " + t("ราคาประมาณการต่อชิ้น", "Estimated per item")).apply { setTextColor(red) })
        val item = selectedItem
        if (item != null && item.sizes.size > 1) {
            add(parent, text(t("ขนาด", "Size"), 18f, true))
            item.sizes.forEach { size -> add(parent, action(size.name + if (size.available) "" else t(" · หมด", " · unavailable"),
                detail.size == size.name) {
                if (size.available) openItem(item, size.name, editIndex,
                    CartLine(detail, qty, selectedCodes.toSet(), kitchenNote))
            }) }
        }
        detail.modifiers.groupBy { it.groupCode }.values.forEach { group ->
            add(parent, text(group[0].groupName + if (group[0].minSelect > 0) t(" · ต้องเลือก", " · required") else "", 18f, true))
            group.forEach { modifier -> add(parent, action((if (modifier.code in selectedCodes) "✓ " else "○ ") +
                modifier.name + (if (modifier.priceDelta != 0.0) " +${money(modifier.priceDelta)}" else ""),
                modifier.code in selectedCodes) { toggle(modifier) }) }
        }
        val unmet = unmetGroups()
        if (unmet.isNotEmpty()) add(parent, text(t("ยังต้องเลือก: ", "Still required: ") + unmet.joinToString()).apply { setTextColor(red) })
        val estimate = CartLine(detail, qty, selectedCodes, kitchenNote).estimate()
        add(parent, text(t("ยอดประมาณการ ", "Estimated total ") + money(estimate), 19f, true))
        add(parent, text(t("จำนวน", "Quantity"), 18f, true))
        add(parent, row(action("−") { qty = maxOf(1, qty - 1); render() }, text(qty.toString(), 20f, true).apply {
            gravity = Gravity.CENTER
        }, action("+") { qty = minOf(99, qty + 1); render() }))
        add(parent, text(t("หมายเหตุถึงครัว", "Kitchen note"), 18f, true))
        add(parent, EditText(context).apply {
            hint = t("ไม่ใส่พริก…", "No chili…"); setText(kitchenNote)
            minHeight = dp(52); background = shape(); setPadding(dp(12), dp(8), dp(12), dp(8))
            addTextChangedListener(object : TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
                override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
                    kitchenNote = s?.toString()?.take(300) ?: ""
                }
                override fun afterTextChanged(s: Editable?) {}
            })
        })
        val original = editIndex?.let { cart.getOrNull(it) }
        val changedPrice = original != null && original.estimate() / original.quantity != estimate / qty
        val saveLabel = if (changedPrice) t("ยืนยันราคาใหม่และบันทึก", "Confirm new price and save")
            else if (editIndex != null) t("บันทึกการแก้ไข", "Save changes")
            else t("เพิ่มลงตะกร้า", "Add to cart")
        add(parent, action(saveLabel, true) { saveDetail() }.apply {
            isEnabled = unmet.isEmpty()
        })
    }

    private fun cartContent(parent: LinearLayout) {
        commonNotice(parent)
        add(parent, action(t("← กลับไปเมนู", "← Back to menu")) { screen = "MENU"; render() })
        add(parent, text(t("ตรวจรายการ", "Review your cart"), 23f, true))
        if (cart.isEmpty()) { add(parent, text(t("ตะกร้ายังว่าง", "Your cart is empty"))); return }
        cart.toList().forEachIndexed { index, line ->
            val card = column()
            add(card, text(line.detail.name, 18f, true))
            add(card, text(listOfNotNull(line.detail.size,
                line.detail.modifiers.filter { it.code in line.codes }.joinToString { it.name }.ifBlank { null })
                .joinToString(" · ")))
            if (line.note.isNotBlank()) add(card, text(t("หมายเหตุ: ", "Note: ") + line.note))
            add(card, text(money(line.estimate()) + " · " + t("ประมาณการ", "estimate")).apply { setTextColor(red) })
            add(card, row(action("−") {
                line.quantity = maxOf(1, line.quantity - 1); cartChanged()
            }, text(line.quantity.toString(), 18f, true).apply { gravity = Gravity.CENTER }, action("+") {
                line.quantity = minOf(99, line.quantity + 1); cartChanged()
            }))
            add(card, row(action(t("แก้ตัวเลือก", "Edit options")) {
                val item = menu?.items?.firstOrNull { it.sku == line.detail.sku }
                if (item == null || !item.sellable) { notice = errorText("REJECTED"); render() }
                else openItem(item, line.detail.size, index)
            }, action(t("ลบ", "Remove")) { cart.removeAt(index); cartChanged() }))
            panel(parent, card)
        }
        val quote = reviewQuote?.takeIf { reviewSignature == cartSignature() }
        if (quote != null) {
            add(parent, text("${quote.store} · ${quote.branch}"))
            quote.lines.forEach { line ->
                add(parent, text("${line.name} ${line.size} × ${line.quantity} · ${money(line.amount)}"))
                if (line.modifiers.isNotEmpty()) add(parent, text(line.modifiers.joinToString(" · ")))
            }
            add(parent, text(t("ยอดจากระบบขณะตรวจ", "Server quote at review") + " ${money(quote.total)}", 20f, true))
        } else {
            add(parent, text(t("กำลังตรวจราคาและรายการกับระบบ", "Checking items and prices with the server")))
        }
        reviewError?.let { add(parent, text(errorText(it)).apply { setTextColor(red) }) }
        add(parent, action(if (reviewBusy) t("กำลังตรวจ…", "Checking…") else t("ตรวจยอดอีกครั้ง", "Refresh quote")) {
            refreshReviewQuote()
        }.apply { isEnabled = !reviewBusy && cart.isNotEmpty() })
        add(parent, text(t("พนักงานจะตรวจราคา สต็อก และยอดจริงใน POS ก่อนรับคำขอ คำขอนี้ยังไม่ใช่ยอดขายหรือการชำระเงิน",
            "Staff will confirm prices, stock and the final total in POS. This request is not a sale or payment.")).apply { setTextColor(muted) })
        if (menuError != null || menu?.readiness != "READY") add(parent,
            text(errorText(menuError ?: "PAUSED")).apply { setTextColor(red) })
        add(parent, action(if (busy) t("กำลังส่ง…", "Submitting…") else t("ส่งให้พนักงานตรวจ", "Send for staff review"), true) {
            submit()
        }.apply { isEnabled = !busy && !reviewBusy && quote != null && menuError == null
            && menu?.readiness == "READY" && mode != null })
    }

    private fun uncertainContent(parent: LinearLayout) {
        add(parent, text(t("ยังไม่ทราบผลการส่งคำขอ", "Submission result is unknown"), 23f, true))
        add(parent, text(t("อาจส่งถึงร้านแล้ว ระบบเก็บคำขอและรหัสเดิมไว้ กรุณาให้พนักงานตรวจใน POS หรือกดตรวจคำขอเดิม ห้ามเริ่มสั่งใหม่ตอนนี้",
            "The request may have reached the store. The same request is saved. Ask staff to check POS or retry the same request. Do not start a new order yet.")))
        commonNotice(parent)
        add(parent, action(if (busy) t("กำลังตรวจ…", "Checking…") else t("ตรวจคำขอเดิม", "Check the same request"), true) {
            retryUncertain()
        }.apply { isEnabled = !busy })
        add(parent, action(t("เรียกพนักงาน", "Ask staff")) { showHelp() })
    }

    private fun statusContent(parent: LinearLayout) {
        commonNotice(parent)
        val current = submission
        if (current == null) {
            add(parent, text(t("กำลังตรวจสถานะคำขอ…", "Checking request status…"), 20f, true))
            statusError?.let { add(parent, text(errorText(it)).apply { setTextColor(red) }) }
            add(parent, action(t("ตรวจอีกครั้ง", "Check again")) { refreshStatus() })
            return
        }
        val title = when (current.status) {
            "PENDING" -> t("ส่งคำขอแล้ว · รอพนักงานตรวจ", "Request sent · waiting for staff")
            "ACCEPTED" -> if (current.payment?.state == "PAID" && statusError == null)
                t("ชำระเงินสำเร็จ", "Payment confirmed") else t("ร้านรับรายการแล้ว", "Staff accepted the request")
            "REJECTED" -> t("ร้านไม่สามารถรับรายการ", "Request declined")
            "EXPIRED" -> t("คำขอหมดอายุ", "Request expired")
            else -> t("กำลังตรวจสถานะ", "Checking status")
        }
        add(parent, text(title, 23f, true))
        add(parent, text(t("รหัสคำขอ: ", "Request code: ") + current.id.take(8).uppercase(), 20f, true))
        add(parent, text(t("รหัสนี้ยังไม่ใช่เลขคิวรับอาหาร", "This request code is not the pickup number.")).apply {
            setTextColor(muted)
        })
        add(parent, text(when (current.status) {
            "PENDING" -> t("คำขอยังไม่ใช่ออเดอร์ พนักงานจะตรวจรายการก่อน", "This is not an order yet. Staff will review it.")
            "ACCEPTED" -> if (current.payment?.state == "PAID" && statusError == null)
                t("POS ยืนยันการชำระเงินแล้ว", "The POS has confirmed payment.")
                else t("พนักงานรับรายการแล้ว รอยอดจาก POS หรือชำระที่เคาน์เตอร์", "Accepted. Wait for the POS total or pay at the counter.")
            "REJECTED" -> current.rejectionReason ?: t("กรุณาเรียกพนักงาน", "Please ask staff.")
            else -> t("กรุณาเรียกพนักงานก่อนสั่งใหม่", "Please ask staff before ordering again.")
        }))
        when (visibleKioskPaymentState(current.payment?.state, statusError, menu?.readiness, menuError)) {
            "READY" -> {
                add(parent, text(t("POS ยืนยันยอดแล้ว · รอชำระ", "POS confirmed total · awaiting payment"), 19f, true))
                current.payment?.lines.orEmpty().forEach { line -> add(parent,
                    text("${line.name} × ${line.quantity} · ${money(line.amount)}")) }
                current.payment?.amountDue?.let { add(parent, text(t("ยอดชำระ ", "Amount due ") + money(it), 22f, true)) }
                if ("CASH" in current.payment?.methods.orEmpty()) add(parent, text(t(
                    "ชำระเงินสดที่เคาน์เตอร์ แล้วรอ POS ยืนยันรับเงินจริง", "Pay cash at the counter and wait for POS confirmation.")))
                add(parent, text(t("QR ยังไม่เปิดให้ชำระบนจอนี้", "QR payment is unavailable on this screen.")).apply { setTextColor(muted) })
            }
            "PAID" -> {
                add(parent, text(t("POS ยืนยันรับเงินแล้ว", "Payment confirmed by POS"), 20f, true).apply { setTextColor(Color.rgb(18, 104, 60)) })
                current.payment?.pickupNumber?.let { add(parent, text(t("เลขรับอาหาร: ", "Pickup number: ") + it, 21f, true)) }
                val pickupMessage = when (current.payment?.pickupStatus) {
                    "PREPARING" -> t("กำลังเตรียมอาหาร", "Preparing your order")
                    "READY" -> t("พร้อมรับอาหารที่เคาน์เตอร์", "Ready to collect at the counter")
                    "COLLECTED" -> t("รับอาหารแล้ว", "Collected")
                    "CANCELLED" -> t("เลขคิวนี้ถูกยกเลิก กรุณาติดต่อพนักงาน", "This pickup number was cancelled. Please ask staff.")
                    else -> null
                }
                pickupMessage?.let { add(parent, text(it, 19f)) }
                if (current.payment?.pickupNumber == null) add(parent, text(t(
                    "ยังไม่มีเลขรับอาหาร กรุณาแจ้งรหัสคำขอให้พนักงานตรวจ",
                    "No pickup number is available yet. Ask staff to check the request code.")))
            }
            "COUNTER_ONLY" -> add(parent, text(t("กรุณาชำระที่เคาน์เตอร์ ยอดบนจอนี้อาจเปลี่ยนแล้ว", "Please pay at the counter. The bill may have changed.")))
        }
        statusError?.let { add(parent, text(t("ติดตามสถานะไม่ได้ · ", "Status unavailable · ") + errorText(it)).apply { setTextColor(red) }) }
        if (current.payment?.state == "READY" && (menuError != null || menu?.readiness != "READY"))
            add(parent, text(t("ตรวจยอดปัจจุบันไม่ได้ กรุณาชำระที่เคาน์เตอร์", "Cannot verify the current amount. Please pay at the counter.")).apply { setTextColor(red) })
        if (current.status == "PENDING" || current.status == "ACCEPTED") add(parent,
            action(t("ตรวจสถานะอีกครั้ง", "Check status again")) { refreshStatus() })
        if (current.status != "PENDING") add(parent, action(t("เสร็จสิ้น / ลูกค้าคนถัดไป", "Done / next customer")) {
            resetForNextCustomer()
        })
        else add(parent, action(t("เรียกพนักงาน", "Ask staff")) { showHelp() })
    }
}
