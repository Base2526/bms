package com.jachoei.bms.kiosk

import android.annotation.SuppressLint
import android.app.ActivityManager
import android.app.AlertDialog
import android.app.admin.DevicePolicyManager
import android.content.ClipboardManager
import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.net.Uri
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.text.InputType
import android.text.method.PasswordTransformationMethod
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.GeolocationPermissions
import android.webkit.PermissionRequest
import android.webkit.SslErrorHandler
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.webkit.WebStorage
import android.net.http.SslError
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import java.io.ByteArrayInputStream
import java.time.ZoneId
import java.util.concurrent.Executors

/** Native device shell. The Web service owns every proposal, price, POS action and receipt. */
class KioskActivity : ComponentActivity() {
    private val brandRed = Color.rgb(200, 16, 46)
    private val ink = Color.rgb(36, 29, 32)
    private val mutedInk = Color.rgb(105, 94, 98)
    private val pageColor = Color.rgb(252, 249, 248)
    private val softColor = Color.rgb(251, 243, 244)
    private val borderColor = Color.rgb(230, 218, 220)
    private val session = KioskSession()
    private val reviewGate = KioskReviewGate()
    private val worker = Executors.newSingleThreadExecutor()
    private val handler = Handler(Looper.getMainLooper())
    private val api = KioskDeviceApi(HttpsKioskTransport())
    private val printerStore by lazy { KioskPrinterConfigStore(this) }
    private val printerDiscovery by lazy { KioskPrinterDiscovery(this) }
    private val lanPrinter = KioskLanPrinter()
    private val allowedOrigins = KioskUrlPolicy.originsForBuild(if (BuildConfig.DEBUG) BuildConfig.DEBUG_ORIGIN else "")
    private lateinit var store: SecureConfigStore
    private lateinit var diagnostics: KioskDiagnostics
    private lateinit var root: FrameLayout
    private var config: KioskConfig? = null
    @Volatile private var guest: WebView? = null // shouldInterceptRequest also runs off the UI thread.
    private var nativeGuest: RestaurantKioskGuest? = null
    private var guestCover: View? = null
    private var guestPageState = GuestPageState.LOADING
    private var guestLoadEpoch = 0L
    private var awaitingPageStart = false
    private var maintenanceDeadline = 0L
    private var foreground = false
    private var pendingResumeCheck = false
    private var personalTestConsent = false

    private val heartbeat = object : Runnable {
        override fun run() {
            if (session.screen == Screen.GUEST && foreground && guestPresent())
                verifySaved(false, coverWhileChecking = false)
            diagnostics.flush()
            handler.postDelayed(this, 15_000)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        diagnostics = KioskDiagnostics.get(this) // First, so a crash in the rest of startup is noted.
        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        store = SecureConfigStore(this, allowedOrigins)
        root = FrameLayout(this).apply { setBackgroundColor(pageColor) }
        setContentView(root)
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() { /* No guest history or OS exit. */ }
        })
        try {
            config = synchronized(configLock) { store.read() }
            pointDiagnostics()
            reviewGate.onColdStart(config != null)
            if (config == null) showSetup() else showReview()
        } catch (_: KioskConfigError) { storageFailed() }
        handler.postDelayed(heartbeat, 15_000)
    }

    override fun onResume() {
        super.onResume()
        foreground = true
        if (pendingResumeCheck && config != null) {
            pendingResumeCheck = false
            verifySaved(!guestPresent())
        } else if (session.screen == Screen.GUEST && guestPresent()) verifySaved(false)
    }

    override fun onPause() {
        foreground = false
        printerDiscovery.stop()
        if (lockMaintenanceOnPause(session.screen, maintenanceDeadline, guestPresent())) {
            if (config == null && session.screen == Screen.SETUP) {
                // First pairing has no saved device or guest request to recover.
                // Rebuild the form so URL and credential fields never survive backgrounding.
                showSetup("SETUP_INTERRUPTED")
            } else {
                if (config != null) reviewGate.requireReview()
                showRecovery("MAINTENANCE_LOCKED")
            }
        }
        if (config != null && (session.screen == Screen.GUEST || session.screen == Screen.VERIFYING))
            pendingResumeCheck = true
        if (guestPresent()) coverGuest("กำลังตรวจสอบเครื่อง…")
        super.onPause()
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        printerDiscovery.stop()
        destroyGuest()
        worker.shutdownNow()
        super.onDestroy()
    }

    override fun onUserInteraction() {
        super.onUserInteraction()
        nativeGuest?.onInteraction()
    }

    private fun pointDiagnostics() {
        val saved = config ?: return
        KioskUrlPolicy.parse(saved.url, allowedOrigins)?.let { diagnostics.configure(it, saved.credential) }
    }
    private fun storageFailed() {
        diagnostics.record(KioskFaultSource.STORAGE, "KIOSK_STORAGE")
        showRecovery("STORAGE")
    }
    private fun lockTaskFailed() {
        diagnostics.record(KioskFaultSource.LOCK_TASK, "KIOSK_LOCK_TASK_REQUIRED")
        showRecovery("DPC_REQUIRED")
    }
    private fun pageFault(code: String, httpStatus: Int? = null, nativeCode: Int? = null) =
        diagnostics.record(KioskFaultSource.PAGE, code,
            KioskFaultDetails(httpStatus = httpStatus, nativeCode = nativeCode))
    private fun pageUnavailable() {
        pageFault("KIOSK_PAGE_UNAVAILABLE")
        showRecovery("PAGE_UNAVAILABLE")
    }
    private fun navigationBlocked() {
        pageFault("KIOSK_PAGE_BLOCKED")
        showRecovery("NAVIGATION")
    }
    private fun guestOpened() = diagnostics.recovered(KioskFaultSource.APP, KioskFaultSource.RENDERER,
        KioskFaultSource.PAGE, KioskFaultSource.STORAGE, KioskFaultSource.LOCK_TASK)

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density + 0.5f).toInt()
    private fun guestPresent(): Boolean = guest != null || nativeGuest != null

    private fun hasPairingNetwork(): Boolean {
        val manager = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val active = manager.activeNetwork ?: return false
        return manager.getNetworkCapabilities(active)?.hasCapability(
            NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
    }

    private fun surface(fill: Int, border: Int? = null, radius: Int = 14): GradientDrawable =
        GradientDrawable().apply {
            setColor(fill)
            cornerRadius = dp(radius).toFloat()
            if (border != null) setStroke(dp(1), border)
        }

    private fun label(value: String, size: Float = 18f): TextView = TextView(this).apply {
        text = value
        textSize = size
        setTextColor(ink)
        setPadding(0, dp(4), 0, dp(4))
    }

    private fun button(value: String, secondary: Boolean = false, action: () -> Unit): Button = Button(this).apply {
        text = value
        isAllCaps = false
        textSize = 16f
        setTextColor(if (secondary) ink else Color.WHITE)
        background = RippleDrawable(
            ColorStateList.valueOf(if (secondary) Color.argb(32, 200, 16, 46)
                else Color.argb(70, 255, 255, 255)),
            surface(if (secondary) Color.WHITE else brandRed, if (secondary) borderColor else null),
            null)
        minHeight = dp(52)
        minimumHeight = dp(52)
        setPadding(dp(16), dp(10), dp(16), dp(10))
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(10) }
        setOnClickListener { action() }
    }

    private fun field(hintText: String, secret: Boolean = false): EditText = EditText(this).apply {
        hint = hintText
        inputType = if (secret) InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            else InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
        setSingleLine(true)
        textSize = 16f
        setTextColor(ink)
        setHintTextColor(mutedInk)
        background = surface(Color.WHITE, borderColor)
        minHeight = dp(52)
        setPadding(dp(14), dp(10), dp(14), dp(10))
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(14) }
        if (secret) {
            isLongClickable = false
            setTextIsSelectable(false)
            transformationMethod = PasswordTransformationMethod.getInstance()
        }
    }

    private fun infoRow(caption: String, value: String): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(14), dp(12), dp(14), dp(12))
        background = surface(softColor, radius = 12)
        addView(label(caption, 13f).apply { setTextColor(mutedInk) })
        addView(label(value, 17f).apply {
            setTypeface(typeface, android.graphics.Typeface.BOLD)
        })
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(12) }
    }

    private fun stepRow(number: String, title: String, detail: String): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.TOP
        val badge = label(number, 14f).apply {
            gravity = Gravity.CENTER
            setTextColor(brandRed)
            setTypeface(typeface, android.graphics.Typeface.BOLD)
            background = surface(softColor, radius = 16)
        }
        addView(badge, LinearLayout.LayoutParams(dp(32), dp(32)))
        addView(LinearLayout(this@KioskActivity).apply {
            orientation = LinearLayout.VERTICAL
            addView(label(title, 16f).apply {
                setTypeface(typeface, android.graphics.Typeface.BOLD)
            })
            addView(label(detail, 14f).apply { setTextColor(mutedInk) })
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
            leftMargin = dp(10)
        })
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(16) }
    }

    private fun panel(title: String, message: String = "", content: (LinearLayout) -> Unit = {}) {
        root.removeAllViews()
        ViewCompat.setOnApplyWindowInsetsListener(root, null)
        root.setPadding(0, 0, 0, 0)
        root.setBackgroundColor(pageColor)
        window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or
            View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(20), dp(20), dp(24))
            val brand = LinearLayout(this@KioskActivity).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                val mark = label("B", 26f).apply {
                    gravity = Gravity.CENTER
                    setTextColor(Color.WHITE)
                    setTypeface(typeface, android.graphics.Typeface.BOLD)
                    background = surface(brandRed, radius = 12)
                }
                addView(mark, LinearLayout.LayoutParams(dp(42), dp(42)))
                addView(label("BMS Kiosk", 18f).apply {
                    setTypeface(typeface, android.graphics.Typeface.BOLD)
                    setPadding(dp(10), 0, 0, 0)
                })
            }
            addView(brand, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(18) })
            addView(label("สำหรับผู้ดูแลเครื่อง", 13f).apply { setTextColor(brandRed) })
            addView(label(title, 27f).apply {
                setTypeface(typeface, android.graphics.Typeface.BOLD)
                layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(8) }
            })
            if (message.isNotBlank()) addView(label(message, 16f).apply {
                setTextColor(mutedInk)
                setLineSpacing(dp(3).toFloat(), 1f)
            })
            val body = LinearLayout(this@KioskActivity).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(dp(16), dp(18), dp(16), dp(10))
                background = surface(Color.WHITE, borderColor, 18)
            }
            content(body)
            if (body.childCount > 0) addView(body,
                LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(22) })
        }
        val scroll = ScrollView(this).apply {
            isFillViewport = true
            addView(column)
        }
        ViewCompat.setOnApplyWindowInsetsListener(scroll) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or
                WindowInsetsCompat.Type.displayCutout())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            view.setPadding(0, bars.top, 0, maxOf(bars.bottom, ime.bottom))
            insets
        }
        root.addView(scroll, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT))
        ViewCompat.requestApplyInsets(scroll)
    }

    private fun showSetup(error: String = "", fromMaintenance: Boolean = false) {
        val screenTicket = session.move(Screen.SETUP)
        destroyGuest()
        personalTestConsent = false
        if (!fromMaintenance) maintenanceDeadline = 0L
        panel("จับคู่กับสาขา", if (error.isBlank())
            "ผู้ติดตั้งกรอก URL สาขาและรหัสเครื่องที่แสดงครั้งเดียว" else message(error)) { column ->
            val urlInput = field("https://…/kiosk/…").apply { contentDescription = "URL จอลูกค้า" }
            val credentialInput = field("bmsk_…", true).apply {
                contentDescription = "รหัสเครื่อง"
                background = ColorDrawable(Color.TRANSPARENT)
                importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
            }
            column.addView(label("URL จอลูกค้า", 14f).apply {
                setTypeface(typeface, android.graphics.Typeface.BOLD)
            })
            column.addView(urlInput)
            column.addView(label("รหัสเครื่อง", 14f).apply {
                setTypeface(typeface, android.graphics.Typeface.BOLD)
            })
            val credentialRow = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                background = surface(Color.WHITE, borderColor)
            }
            credentialInput.setOnFocusChangeListener { _, focused ->
                credentialRow.background = surface(Color.WHITE, if (focused) brandRed else borderColor)
            }
            credentialRow.addView(credentialInput, LinearLayout.LayoutParams(0,
                ViewGroup.LayoutParams.MATCH_PARENT, 1f))
            val paste = button("วาง", secondary = true) {
                val value = try {
                    val clip = (getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).primaryClip
                    if (clip != null && clip.itemCount > 0) clip.getItemAt(0).text?.toString() ?: ""
                    else ""
                } catch (_: Exception) { "" }
                if (KioskUrlPolicy.validCredential(value)) credentialInput.setText(value)
                else {
                    credentialInput.text.clear()
                    credentialInput.error = "คลิปบอร์ดไม่มีรหัสเครื่องที่ถูกต้อง"
                }
            }.apply {
                contentDescription = "วางรหัสเครื่องจากคลิปบอร์ด"
                setTextColor(brandRed)
                background = RippleDrawable(ColorStateList.valueOf(Color.argb(32, 200, 16, 46)),
                    ColorDrawable(Color.TRANSPARENT), null)
                minWidth = 0
                minimumWidth = 0
                setPadding(dp(6), 0, dp(6), 0)
            }
            credentialRow.addView(View(this).apply { setBackgroundColor(borderColor) },
                LinearLayout.LayoutParams(dp(1), dp(30)))
            credentialRow.addView(paste, LinearLayout.LayoutParams(dp(64),
                ViewGroup.LayoutParams.MATCH_PARENT))
            column.addView(credentialRow, LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(56)).apply { bottomMargin = dp(14) })
            column.addView(label("หากสลับไปแอปอื่น ข้อมูลที่กรอกจะถูกล้าง กลับมาวางรหัสและตรวจสาขาได้ทันที", 13f).apply {
                setTextColor(mutedInk)
                background = surface(softColor, radius = 12)
                setPadding(dp(12), dp(12), dp(12), dp(12))
            }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(18) })
            val connectionNotice = label("", 14f).apply {
                setTextColor(brandRed)
                visibility = View.GONE
            }
            column.addView(connectionNotice)
            column.addView(button("ตรวจสอบร้านและสาขา") {
                if (!foreground || !session.isCurrent(screenTicket, Screen.SETUP)) return@button
                if (fromMaintenance && SystemClock.elapsedRealtime() >= maintenanceDeadline) {
                    verifySaved(true); return@button
                }
                val parsed = KioskUrlPolicy.parse(urlInput.text.toString(), allowedOrigins)
                val token = credentialInput.text.toString()
                if (parsed == null) {
                    urlInput.error = "URL จอลูกค้าไม่ถูกต้อง"
                    credentialInput.text.clear()
                    return@button
                }
                if (!KioskUrlPolicy.validCredential(token)) {
                    credentialInput.text.clear()
                    credentialInput.error = "รหัสเครื่องไม่ถูกต้อง"
                    return@button
                }
                if (!hasPairingNetwork()) {
                    connectionNotice.text = "เครื่องนี้ยังไม่เชื่อมต่อเครือข่าย เปิด Wi-Fi แล้วกดตรวจสอบอีกครั้ง"
                    connectionNotice.visibility = View.VISIBLE
                    return@button
                }
                connectionNotice.visibility = View.GONE
                credentialInput.text.clear()
                val ticket = session.move(Screen.VERIFYING)
                panel("กำลังตรวจสอบ", "ตรวจ URL, เครื่อง และ PIN กับ BMS…")
                runTask(ticket, Screen.VERIFYING, KioskFaultSource.SETUP, {
                    val status = api.status(parsed, token)
                    if (!status.pinConfigured) throw KioskApiError("NO_PIN")
                    val binding = api.bind(parsed, token, status.pinVersion)
                    val public = api.publicIdentity(parsed)
                    if (status.branch != binding || binding != public) throw KioskApiError("BINDING")
                    Pair(KioskConfig(parsed.value, token, status.pinVersion), binding)
                }, { (proposal, branch) ->
                    showSetupConfirmation(proposal, branch, fromMaintenance)
                }, { code -> showSetup(code, fromMaintenance) })
            })
            if (config != null) column.addView(button("ยกเลิกและกลับจอลูกค้า", secondary = true) { verifySaved(true) })
        }
    }

    private fun showSetupConfirmation(proposal: KioskConfig, branch: BranchIdentity,
                                      fromMaintenance: Boolean) {
        val screenTicket = session.move(Screen.SETUP)
        panel("ยืนยันสาขาก่อนบันทึก", "ตรวจว่าร้านและสาขาตรงกับจอเครื่องนี้ รหัสเครื่องจะไม่แสดงซ้ำ") { column ->
            column.addView(infoRow("ร้านที่ server ตรวจพบ", branch.storeName))
            column.addView(infoRow("สาขาที่ server ตรวจพบ", branch.locationName))
            column.addView(button("ตรงกับสาขานี้ — บันทึก") {
                if (!foreground || !session.isCurrent(screenTicket, Screen.SETUP)) return@button
                if (fromMaintenance && SystemClock.elapsedRealtime() >= maintenanceDeadline) {
                    verifySaved(true); return@button
                }
                savePairing(proposal)
            })
            column.addView(button("ยกเลิก", secondary = true) { showSetup(fromMaintenance = fromMaintenance) })
        }
    }

    /** The diagnostic queue must start a new pairing on disk before a different URL or credential is saved. */
    private fun savePairing(proposal: KioskConfig) {
        val previous = config
        session.move(Screen.VERIFYING)
        panel("กำลังบันทึก")
        worker.execute {
            val saved = try {
                synchronized(configLock) { // A recreated activity waits here instead of reading the old pairing.
                    if (worker.isShutdown) return@execute
                    if (previous != proposal) printerStore.clear() // A new pairing must not retain another branch's printer.
                    if (previous?.url != proposal.url || previous.credential != proposal.credential)
                        diagnostics.startPairing()
                    store.write(proposal)
                }
                true
            } catch (_: Exception) { false }
            runOnUiThread {
                if (isDestroyed) return@runOnUiThread
                if (saved) config = proposal
                pointDiagnostics()
                if (!saved) { storageFailed(); return@runOnUiThread }
                // Also after a pause during the save: review keeps the guest closed until POS check and PIN.
                maintenanceDeadline = 0L
                showReview()
            }
        }
    }

    private fun verifySaved(freshGuest: Boolean, coverWhileChecking: Boolean = true) {
        printerDiscovery.stop()
        if (freshGuest && guestPresent()) destroyGuest()
        if (reviewGate.required) { showReview(); return }
        if (freshGuest) maintenanceDeadline = 0L
        val saved = config ?: run { showSetup(); return }
        val parsed = KioskUrlPolicy.parse(saved.url, allowedOrigins) ?: run {
            diagnostics.record(KioskFaultSource.DEVICE, "KIOSK_BINDING")
            showRecovery("BINDING"); return
        }
        val existing = !freshGuest && guestPresent()
        val ticket = session.move(Screen.VERIFYING)
        when (verificationPresentation(existing, coverWhileChecking)) {
            VerificationPresentation.KEEP_VISIBLE -> Unit
            VerificationPresentation.KEEP_COVERED -> coverGuest("กำลังตรวจสอบเครื่อง…")
            VerificationPresentation.REPLACE_WITH_PANEL -> {
                destroyGuest()
                panel("กำลังตรวจสอบเครื่อง", "ตรวจสิทธิ์เครื่องและ URL กับ BMS…")
            }
        }
        runTask(ticket, Screen.VERIFYING, KioskFaultSource.DEVICE, {
            val status = api.status(parsed, saved.credential)
            if (!status.pinConfigured) throw KioskApiError("NO_PIN")
            if (status.pinVersion != saved.pinVersion) throw KioskApiError("PIN_CHANGED")
            api.bind(parsed, saved.credential, saved.pinVersion)
        }, {
            if (!foreground) {
                pendingResumeCheck = true
                if (existing) coverGuest("กำลังตรวจสอบเครื่อง…")
                return@runTask
            }
            if (existing) {
                session.move(Screen.GUEST)
                if (nativeGuest != null) {
                    uncoverGuest()
                    return@runTask
                }
                when (guestPageState.afterDeviceValidation()) {
                    ValidatedPageAction.REVEAL -> uncoverGuest()
                    ValidatedPageAction.WAIT_FOR_LOAD -> Unit
                    ValidatedPageAction.RELOAD_INITIAL -> {
                        guestPageState = GuestPageState.LOADING
                        guestLoadEpoch += 1
                        awaitingPageStart = true
                        coverGuest("กำลังเปิดเมนูอีกครั้ง…", allowRetry = false)
                        try {
                            guest?.let { web ->
                                web.reload()
                                scheduleGuestLoadTimeout(web, guestLoadEpoch)
                            }
                        } catch (_: Exception) { pageUnavailable() }
                    }
                    ValidatedPageAction.STAFF_REVIEW -> coverGuest(
                        "หน้า Kiosk โหลดล้มเหลว ให้พนักงานตรวจรหัสคำขอใน POS ก่อนเริ่มจอใหม่")
                }
            }
            else showGuest(parsed)
        }, { code ->
            if (code in setOf("REVOKED", "BINDING", "URL_UNAVAILABLE", "WRONG_BRANCH", "PIN_CHANGED", "NO_PIN", "REDIRECT"))
                showRecovery(code)
            else if (existing) {
                session.move(Screen.GUEST)
                coverGuest("เชื่อมต่อ BMS ไม่ได้ กรุณาเรียกพนักงาน (${message(code)})")
            } else showRecovery(code)
        })
    }

    @SuppressLint("SetJavaScriptEnabled") // Existing Next.js customer page requires JS; native bridge stays absent.
    private fun showGuest(url: KioskUrl) {
        val dpm = getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
        val admission = guestAdmission(BuildConfig.DEBUG, dpm.isLockTaskPermitted(packageName),
            personalTestConsent)
        if (admission == GuestAdmission.BLOCKED) { lockTaskFailed(); return }
        if (admission == GuestAdmission.MANAGED) {
            try { startLockTask() } catch (_: Exception) { lockTaskFailed(); return }
            val am = getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
            if (am.lockTaskModeState != ActivityManager.LOCK_TASK_MODE_LOCKED) {
                lockTaskFailed(); return
            }
        }
        session.move(Screen.GUEST)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        window.decorView.systemUiVisibility = if (admission == GuestAdmission.MANAGED)
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or View.SYSTEM_UI_FLAG_FULLSCREEN or
                View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
        else View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
        root.removeAllViews()
        if (admission == GuestAdmission.PERSONAL_TEST) {
            ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
                val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or
                    WindowInsetsCompat.Type.displayCutout())
                val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
                view.setPadding(0, bars.top, 0, maxOf(bars.bottom, ime.bottom))
                insets
            }
            ViewCompat.requestApplyInsets(root)
        } else {
            ViewCompat.setOnApplyWindowInsetsListener(root, null)
            root.setPadding(0, 0, 0, 0)
        }
        if (url.workflow == "restaurant") {
            val credential = config?.credential ?: run { storageFailed(); return }
            if (admission == GuestAdmission.MANAGED) {
                ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
                    val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
                    view.setPadding(0, 0, 0, ime.bottom)
                    insets
                }
                ViewCompat.requestApplyInsets(root)
            }
            val native = RestaurantKioskGuest(this, url, worker, KioskAttemptStore(this),
                onStaff = { confirmMaintenance() }, onRevoked = { showRecovery("URL_UNAVAILABLE") },
                api = RestaurantKioskApi(HttpsKioskTransport(1_048_576), credential),
                diagnostics = diagnostics)
            nativeGuest = native
            guestPageState = GuestPageState.READY // Native UI has its own visible loading/error states.
            if (admission == GuestAdmission.PERSONAL_TEST) {
                val testLayout = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
                testLayout.addView(native.view, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                    0, 1f))
                testLayout.addView(label("ทดสอบกับ server · เครื่องไม่ถูกล็อก", 13f).apply {
                    gravity = Gravity.CENTER
                    setTextColor(brandRed)
                    setTypeface(typeface, android.graphics.Typeface.BOLD)
                    background = surface(softColor)
                }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(36)))
                root.addView(testLayout, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT))
            } else root.addView(native.view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT))
            try { native.start() } catch (_: KioskConfigError) {
                diagnostics.record(KioskFaultSource.ORDER_STORAGE, "KIOSK_STORAGE")
                showRecovery("STORAGE"); return
            }
            guestOpened()
            return
        }
        val bound = url.value
        val web = try { WebView(this) } catch (_: Exception) { pageUnavailable(); return }
        guest = web
        guestPageState = GuestPageState.LOADING
        guestLoadEpoch += 1
        awaitingPageStart = true
        web.settings.apply {
            javaScriptEnabled = true // Required by the existing Next.js customer page.
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            allowFileAccessFromFileURLs = false
            allowUniversalAccessFromFileURLs = false
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(false)
            mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW
            safeBrowsingEnabled = true
        }
        CookieManager.getInstance().setAcceptCookie(false)
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false)
        web.webChromeClient = object : WebChromeClient() {
            override fun onCreateWindow(view: WebView?, isDialog: Boolean, isUserGesture: Boolean,
                                        resultMsg: android.os.Message?): Boolean = false
            override fun onShowFileChooser(webView: WebView?, filePathCallback: android.webkit.ValueCallback<Array<Uri>>?,
                                           fileChooserParams: FileChooserParams?): Boolean {
                filePathCallback?.onReceiveValue(null)
                return true
            }
            override fun onPermissionRequest(request: PermissionRequest?) { request?.deny() }
            override fun onGeolocationPermissionsShowPrompt(origin: String?, callback: GeolocationPermissions.Callback?) {
                callback?.invoke(origin, false, false)
            }
        }
        web.setDownloadListener { _, _, _, _, _ -> /* Guest downloads are disabled. */ }
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest): Boolean {
                if (guest !== web) return true
                val target = request.url.toString()
                if (request.isForMainFrame && !GuestNavigationPolicy.allowTopLevel(target, url)) {
                    runOnUiThread { if (guest === web) navigationBlocked() }
                    return true
                }
                return !GuestNavigationPolicy.allowResource(target, url)
            }
            override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest): WebResourceResponse? =
                if (guest === web && GuestNavigationPolicy.allowResource(request.url.toString(), url)) null else WebResourceResponse(
                    "text/plain", "UTF-8", ByteArrayInputStream(byteArrayOf()))
            override fun onPageStarted(view: WebView?, target: String?, favicon: android.graphics.Bitmap?) {
                if (guest === web && (target == null || !GuestNavigationPolicy.allowTopLevel(target, url))) {
                    view?.stopLoading(); navigationBlocked()
                } else if (guest === web && guestPageState == GuestPageState.READY) {
                    view?.stopLoading()
                    pageUnavailable()
                } else if (guest === web) {
                    awaitingPageStart = false
                }
            }
            override fun onPageFinished(view: WebView?, target: String?) {
                if (guest === web && target == bound && !awaitingPageStart && guestPageState == GuestPageState.LOADING)
                    checkVisibleGuestContent(web, guestLoadEpoch, 0)
            }
            override fun onReceivedSslError(view: WebView?, handler: SslErrorHandler, error: SslError?) {
                handler.cancel()
                if (guest === web && GuestNavigationPolicy.coverForSslError(error?.url, view?.url, url)) {
                    guestPageState = guestPageState.onMainFrameFailure()
                    pageFault("KIOSK_TLS")
                    coverGuest("ใบรับรอง HTTPS ไม่ถูกต้อง กรุณาเรียกพนักงาน")
                }
            }
            override fun onReceivedHttpError(view: WebView?, request: WebResourceRequest,
                                             response: android.webkit.WebResourceResponse) {
                if (guest !== web || !request.isForMainFrame) return
                if (response.statusCode >= 400) {
                    // A WebView document status has no authenticated API error code. The
                    // separate device/URL check decides whether the binding is revoked.
                    guestPageState = guestPageState.onMainFrameFailure()
                    pageFault("KIOSK_PAGE_UNAVAILABLE", httpStatus = response.statusCode)
                    coverGuest("หน้า Kiosk ใช้งานไม่ได้ กรุณาเรียกพนักงาน")
                }
            }
            override fun onReceivedError(view: WebView?, request: WebResourceRequest,
                                         error: android.webkit.WebResourceError?) {
                if (guest === web && request.isForMainFrame) {
                    guestPageState = guestPageState.onMainFrameFailure()
                    pageFault("KIOSK_PAGE_NETWORK", nativeCode = error?.errorCode)
                    coverGuest("เครือข่ายขัดข้อง กรุณาเรียกพนักงาน")
                }
            }
            override fun onRenderProcessGone(view: WebView?, detail: android.webkit.RenderProcessGoneDetail?): Boolean {
                if (guest === web) {
                    diagnostics.record(KioskFaultSource.RENDERER, "KIOSK_RENDERER_CRASHED")
                    showRecovery("PAGE_UNAVAILABLE")
                }
                return true
            }
        }
        if (admission == GuestAdmission.PERSONAL_TEST) {
            val testLayout = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
            testLayout.addView(web, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                0, 1f))
            testLayout.addView(label("ทดสอบกับ server · เครื่องไม่ถูกล็อก", 13f).apply {
                gravity = Gravity.CENTER
                setTextColor(brandRed)
                setTypeface(typeface, android.graphics.Typeface.BOLD)
                background = surface(softColor)
            }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(36)))
            root.addView(testLayout, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT))
        } else root.addView(web, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT))
        val staff = button("พนักงาน", secondary = true) { confirmMaintenance() }
        root.addView(staff, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.END).apply {
            topMargin = dp(16)
            rightMargin = dp(16)
        })
        coverGuest("กำลังเปิดเมนู…", allowRetry = false)
        try { web.loadUrl(bound) } catch (_: Exception) { pageUnavailable() }
        scheduleGuestLoadTimeout(web, guestLoadEpoch)
    }

    private fun scheduleGuestLoadTimeout(web: WebView, epoch: Long) {
        handler.postDelayed({
            if (guest === web && guestLoadEpoch == epoch && guestPageState == GuestPageState.LOADING) {
                guestPageState = GuestPageState.FAILED_INITIAL
                pageFault("KIOSK_PAGE_TIMEOUT")
                coverGuest("หน้า Kiosk ยังไม่แสดงเนื้อหา กรุณาเรียกพนักงาน")
            }
        }, 15_000)
    }

    private fun checkVisibleGuestContent(web: WebView, epoch: Long, attempt: Int) {
        if (guest !== web || guestLoadEpoch != epoch || guestPageState != GuestPageState.LOADING) return
        try {
            web.evaluateJavascript("Boolean(document.body && document.body.innerText && document.body.innerText.trim().length > 0)") {
                if (guest !== web || guestLoadEpoch != epoch || guestPageState != GuestPageState.LOADING)
                    return@evaluateJavascript
                if (it == "true") {
                    guestPageState = GuestPageState.READY
                    guestOpened()
                    if (session.screen == Screen.GUEST && foreground) uncoverGuest()
                } else if (attempt < 20) {
                    handler.postDelayed({ checkVisibleGuestContent(web, epoch, attempt + 1) }, 500)
                } else {
                    guestPageState = GuestPageState.FAILED_INITIAL
                    pageFault("KIOSK_PAGE_BLANK")
                    coverGuest("หน้า Kiosk ว่างเปล่า กรุณาเรียกพนักงาน")
                }
            }
        } catch (_: Exception) { pageUnavailable() }
    }

    private fun confirmMaintenance() {
        AlertDialog.Builder(this).setTitle("เปิดหน้าดูแลจอ?")
            .setMessage("ตะกร้าที่ยังไม่ส่งบนจอนี้จะถูกล้าง หากผลส่งคำขอไม่แน่ชัด ให้พนักงานค้นรหัสคำขอใน POS ก่อนเริ่มจอใหม่")
            .setNegativeButton("ยกเลิก", null)
            .setPositiveButton("ดำเนินการ") { _, _ -> showPin() }.show()
    }

    private fun showReview(error: String = "") {
        val screenTicket = session.move(Screen.REVIEW)
        destroyGuest()
        WebStorage.getInstance().deleteAllData() // Also clear a prior process's WebView storage.
        reviewGate.requireReview()
        personalTestConsent = false
        maintenanceDeadline = 0L
        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        panel("ตรวจคำขอใน POS ก่อนเปิดจอ", (if (error.isBlank()) "" else "${message(error)}\n") +
            "ผลส่งคำขอเดิมอาจไม่แน่ชัด ให้พนักงานตรวจรายการรอรับและรายการล่าสุดใน POS ของสาขานี้ก่อนเปิดจอลูกค้า") { column ->
            val acknowledged = CheckBox(this).apply {
                text = getString(R.string.kiosk_pos_review_acknowledgement)
                textSize = 16f
                setTextColor(ink)
                buttonTintList = android.content.res.ColorStateList.valueOf(brandRed)
                minHeight = dp(52)
            }
            val unmanagedTest = BuildConfig.DEBUG &&
                !(getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager)
                    .isLockTaskPermitted(packageName)
            val testAcknowledged = if (unmanagedTest) CheckBox(this).apply {
                text = "ทดสอบบนเครื่องส่วนตัวเท่านั้น · จอนี้ไม่ถูกล็อก และคำขอจะส่งเข้า server จริง"
                textSize = 15f
                setTextColor(brandRed)
                minHeight = dp(52)
            } else null
            val pin = field("PIN ดูแลจอ", true).apply { contentDescription = "PIN ดูแลจอ" }
            pin.inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
            val continueButton = button("ตรวจ PIN และเปิดจอลูกค้า") {
                if (!foreground || !session.isCurrent(screenTicket, Screen.REVIEW)) return@button
                if (!acknowledged.isChecked || (unmanagedTest && testAcknowledged?.isChecked != true))
                    return@button
                personalTestConsent = unmanagedTest
                val value = pin.text.toString()
                pin.text.clear()
                if (!Regex("[0-9]{6,8}").matches(value)) { showReview("INVALID_PIN"); return@button }
                val saved = config ?: run { showRecovery("STORAGE"); return@button }
                val parsed = KioskUrlPolicy.parse(saved.url, allowedOrigins) ?: run {
                    showRecovery("BINDING"); return@button
                }
                reviewGate.acknowledgePosReview()
                val ticket = session.move(Screen.VERIFYING)
                panel("กำลังตรวจ PIN")
                runTask(ticket, Screen.VERIFYING, KioskFaultSource.PIN, { api.verifyPin(parsed, saved.credential, value) },
                    { version ->
                        if (version != saved.pinVersion) pinChanged()
                        else if (reviewGate.completeAfterVerifiedPin()) verifySaved(true)
                        else showReview()
                    }, { code ->
                        if (code == "REVOKED") showRecovery(code) else showReview(code)
                    })
            }.apply { isEnabled = false; alpha = 0.45f }
            val updateContinue = {
                val enabled = acknowledged.isChecked && (!unmanagedTest || testAcknowledged?.isChecked == true)
                continueButton.isEnabled = enabled
                continueButton.alpha = if (enabled) 1f else 0.45f
            }
            acknowledged.setOnCheckedChangeListener { _, _ -> updateContinue() }
            testAcknowledged?.setOnCheckedChangeListener { _, _ -> updateContinue() }
            column.addView(acknowledged)
            if (testAcknowledged != null) column.addView(testAcknowledged)
            column.addView(label("PIN ดูแลจอ", 14f).apply {
                setTypeface(typeface, android.graphics.Typeface.BOLD)
            })
            column.addView(pin)
            column.addView(continueButton)
        }
    }

    private fun pinChanged() {
        diagnostics.record(KioskFaultSource.PIN, "KIOSK_PIN_CHANGED")
        showRecovery("PIN_CHANGED")
    }

    private fun showPin(error: String = "") {
        val screenTicket = session.move(Screen.PIN)
        destroyGuest()
        panel("PIN ดูแลจอ", if (error.isBlank()) "ตรวจ PIN กับ server ทุกครั้ง" else message(error)) { column ->
            val pin = field("PIN ดูแลจอ", true).apply { contentDescription = "PIN ดูแลจอ" }
            pin.inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
            column.addView(label("PIN ดูแลจอ", 14f).apply {
                setTypeface(typeface, android.graphics.Typeface.BOLD)
            })
            column.addView(pin)
            column.addView(button("ตรวจ PIN") {
                if (!foreground || !session.isCurrent(screenTicket, Screen.PIN)) return@button
                val value = pin.text.toString()
                pin.text.clear()
                val saved = config ?: run { showRecovery("STORAGE"); return@button }
                val parsed = KioskUrlPolicy.parse(saved.url, allowedOrigins) ?: run { showRecovery("BINDING"); return@button }
                if (!Regex("[0-9]{6,8}").matches(value)) {
                    showPin("INVALID_PIN")
                    return@button
                }
                val ticket = session.move(Screen.VERIFYING)
                panel("กำลังตรวจ PIN")
                runTask(ticket, Screen.VERIFYING, KioskFaultSource.PIN, { api.verifyPin(parsed, saved.credential, value) },
                    { version ->
                        if (version != saved.pinVersion) pinChanged()
                        else showMaintenance(fromVerifiedPin = true)
                    }, { code ->
                        if (code == "REVOKED") showRecovery(code)
                        else showPin(code)
                    })
            })
            column.addView(button("กลับจอลูกค้า", secondary = true) { verifySaved(true) })
        }
    }

    private fun showMaintenance(fromVerifiedPin: Boolean = false) {
        if (!fromVerifiedPin && (!foreground || SystemClock.elapsedRealtime() >= maintenanceDeadline)) {
            verifySaved(true)
            return
        }
        printerDiscovery.stop()
        if (fromVerifiedPin) maintenanceDeadline = SystemClock.elapsedRealtime() + 120_000
        session.move(Screen.MAINTENANCE)
        val saved = config ?: run { showRecovery("STORAGE"); return }
        panel("ดูแลจอ", "สิทธิ์ตั้งค่าเครื่องหมดใน 2 นาที และต้องยืนยัน PIN ใหม่เมื่อหมดเวลา") { column ->
            column.addView(infoRow("URL จอลูกค้าที่ผูก", KioskUrlPolicy.masked(saved.url)))
            column.addView(button("กลับจอลูกค้า") { verifySaved(true) })
            if (KioskUrlPolicy.parse(saved.url, allowedOrigins)?.workflow == "restaurant") {
                column.addView(button("ตรวจ POS แล้วเริ่มลูกค้าคนถัดไป", secondary = true) {
                    if (!foreground || SystemClock.elapsedRealtime() >= maintenanceDeadline) {
                        verifySaved(true); return@button
                    }
                    AlertDialog.Builder(this)
                        .setTitle("ล้างคำขอเดิมบนเครื่อง?")
                        .setMessage("ตรวจรหัสคำขอและผลส่งล่าสุดใน POS ของสาขาก่อน คำขอที่ส่งถึง server ยังอยู่ แต่เครื่องนี้จะไม่สามารถกู้รหัสส่วนตัวหรือส่งซ้ำด้วย key เดิมได้")
                        .setNegativeButton("ยกเลิก", null)
                        .setPositiveButton("ตรวจแล้ว · ล้างและเปิดจอใหม่") { _, _ ->
                            if (!foreground || SystemClock.elapsedRealtime() >= maintenanceDeadline) {
                                verifySaved(true); return@setPositiveButton
                            }
                            KioskAttemptStore(this).clear()
                            diagnostics.close(KioskFaultSource.ORDER) // Staff settled it in POS, not this device.
                            verifySaved(true)
                        }.show()
                })
            }
            column.addView(button("เปลี่ยน URL / รหัสเครื่อง", secondary = true) {
                if (SystemClock.elapsedRealtime() > maintenanceDeadline) verifySaved(true)
                else showSetup(fromMaintenance = true)
            })
            column.addView(button("ตั้งค่าเครื่องพิมพ์ใบเสร็จ") { showPrinterSettings() })
            column.addView(button("ดูบันทึกปัญหาของเครื่อง", secondary = true) { showDiagnostics() })
        }
        handler.postDelayed({
            if (maintenanceDeadline > 0L && session.screen in setOf(Screen.MAINTENANCE, Screen.PRINTER, Screen.SETUP, Screen.VERIFYING) &&
                SystemClock.elapsedRealtime() >= maintenanceDeadline)
                verifySaved(true)
        }, (maintenanceDeadline - SystemClock.elapsedRealtime()).coerceAtLeast(0L))
    }

    /** Stays on Screen.MAINTENANCE, so the PIN deadline and the lock on pause apply unchanged. */
    private fun showDiagnostics() {
        if (!foreground || SystemClock.elapsedRealtime() >= maintenanceDeadline) { verifySaved(true); return }
        val ticket = session.move(Screen.MAINTENANCE)
        panel("บันทึกปัญหาของเครื่อง", "เก็บเฉพาะเวลาและรหัสปัญหา ไม่มีรายการสั่งซื้อ ข้อมูลลูกค้า URL หรือ PIN") { column ->
            val summary = label("กำลังอ่านบันทึก…", 16f)
            val list = label("", 13f)
            column.addView(summary)
            column.addView(list)
            column.addView(button("กลับหน้าดูแลจอ") { if (session.isCurrent(ticket, Screen.MAINTENANCE)) showMaintenance() })
            diagnostics.snapshot { snapshot, failure -> runOnUiThread {
                if (!isDestroyed && session.isCurrent(ticket, Screen.MAINTENANCE)) {
                    summary.text = listOfNotNull(
                        "รอส่ง ${snapshot.pending} · server ไม่รับ ${snapshot.rejected} · ตกหล่น ${snapshot.dropped}",
                        if (snapshot.otherPairing > 0) "ก่อนจับคู่ปัจจุบัน ${snapshot.otherPairing} รายการ (ไม่ส่ง)" else null,
                        failure?.let { "ส่งครั้งล่าสุดไม่สำเร็จ: $it" },
                        if (snapshot.storageFailed) "บันทึกลงเครื่องไม่ได้ รายการอาจหายเมื่อปิดแอป" else null,
                    ).joinToString("\n")
                    list.text = snapshot.text(ZoneId.systemDefault()).ifEmpty { "ยังไม่มีปัญหาที่บันทึกไว้" }
                }
            } }
        }
    }

    private fun showPrinterSettings() {
        if (!foreground || SystemClock.elapsedRealtime() >= maintenanceDeadline) { verifySaved(true); return }
        printerDiscovery.stop()
        val ticket = session.move(Screen.PRINTER)
        val saved = printerStore.read()
        panel("ตั้งค่าเครื่องพิมพ์", "เฉพาะ LAN ESC/POS ที่ตอบสถานะ DLE EOT; เครื่องพิมพ์ USB/Bluetooth ต้องรอรุ่นเป้าหมาย") { column ->
            val status = label(if (saved == null) "ยังไม่ตั้งค่า" else "บันทึก ${saved.host}:${saved.port} · ${saved.paperWidth} มม. (ยังไม่ได้ตรวจสถานะ)", 16f)
            val host = field("IPv4 เครื่องพิมพ์ในเครือข่ายภายใน").apply { setText(saved?.host ?: "") }
            val port = field("พอร์ต TCP (ปกติ 9100)").apply {
                inputType = InputType.TYPE_CLASS_NUMBER
                setText((saved?.port ?: 9100).toString())
            }
            var width = saved?.paperWidth ?: 80
            val widthLabel = label("กระดาษ $width มม.", 16f)
            column.addView(status)
            column.addView(host)
            column.addView(port)
            column.addView(widthLabel)
            column.addView(button("กระดาษ 58 มม.") { width = 58; widthLabel.text = "กระดาษ 58 มม." })
            column.addView(button("กระดาษ 80 มม.") { width = 80; widthLabel.text = "กระดาษ 80 มม." })
            val foundList = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
            val foundAddresses = mutableSetOf<String>()
            column.addView(button("ค้นหาเครื่องพิมพ์ LAN") {
                if (!foreground || !session.isCurrent(ticket, Screen.PRINTER)) return@button
                foundList.removeAllViews(); foundAddresses.clear()
                status.text = "กำลังค้นหาเครื่องที่ประกาศ raw TCP บน LAN; หากไม่พบให้กรอก IP เอง"
                printerDiscovery.start({ name, found -> runOnUiThread {
                    if (foreground && session.isCurrent(ticket, Screen.PRINTER)) {
                        val address = "${found.host}:${found.port}"
                        if (foundAddresses.add(address)) {
                            foundList.addView(button("เลือก $name · $address") {
                                host.setText(found.host)
                                port.setText(found.port.toString())
                                status.text = "พบ $name ($address) · กดตรวจการเชื่อมต่อก่อนบันทึก"
                            })
                        }
                        status.text = "พบเครื่องพิมพ์ ${foundAddresses.size} เครื่อง · เลือกเครื่องที่ต้องการ"
                    }
                } }, { runOnUiThread {
                    if (session.isCurrent(ticket, Screen.PRINTER)) status.text = "ค้นหาไม่สำเร็จ; กรอก IPv4 เองได้"
                } })
                handler.postDelayed({ if (session.isCurrent(ticket, Screen.PRINTER)) {
                    printerDiscovery.stop()
                    status.text = if (foundAddresses.isEmpty()) "ไม่พบเครื่องที่ประกาศ raw TCP · กรอก IPv4 เองได้"
                        else "พบเครื่องพิมพ์ ${foundAddresses.size} เครื่อง · เลือกเครื่องที่ต้องการ"
                } }, 10_000)
            })
            column.addView(foundList)
            column.addView(button("ตรวจการเชื่อมต่อและบันทึก") {
                if (!foreground || !session.isCurrent(ticket, Screen.PRINTER)) return@button
                val proposal = KioskPrinterConfig.parse(host.text.toString(), port.text.toString(), width)
                if (proposal == null) { status.text = "กรุณากรอก IPv4 ภายใน, พอร์ต 1024–65535 และกระดาษ 58/80 มม."; return@button }
                status.text = "กำลังตรวจสถานะเครื่องพิมพ์…"
                worker.execute {
                    val result = try { lanPrinter.check(proposal); diagnostics.recovered(KioskFaultSource.PRINTER); null }
                    catch (error: KioskPrinterException) { printerFault(error.state); error.message ?: "เชื่อมต่อไม่ได้" }
                    catch (_: Exception) { printerFault(KioskPrinterState.UNAVAILABLE); "เชื่อมต่อไม่ได้" }
                    runOnUiThread {
                        if (!isDestroyed && foreground && session.isCurrent(ticket, Screen.PRINTER)) {
                            if (result == null) {
                                try { printerStore.write(proposal); status.text = "พร้อม · บันทึกเครื่องพิมพ์แล้ว" }
                                catch (_: Exception) { printerStorageFault(); status.text = "เครื่องพิมพ์พร้อม แต่บันทึกการตั้งค่าไม่ได้" }
                            } else status.text = result
                        }
                    }
                }
            })
            column.addView(button("พิมพ์ใบทดสอบ") {
                if (!foreground || !session.isCurrent(ticket, Screen.PRINTER)) return@button
                val current = printerStore.read()
                if (current == null) {
                    diagnostics.record(KioskFaultSource.PRINTER, "KIOSK_PRINTER_NOT_CONFIGURED")
                    status.text = "ตรวจและบันทึกเครื่องพิมพ์ก่อน"; return@button
                }
                if (KioskPrinterConfig.parse(host.text.toString(), port.text.toString(), width) != current) {
                    status.text = "ข้อมูลบนจอเปลี่ยนแล้ว กรุณาตรวจและบันทึกก่อนพิมพ์ทดสอบ"
                    return@button
                }
                status.text = "กำลังส่งใบทดสอบ…"
                worker.execute {
                    val result = try { lanPrinter.printTest(current); diagnostics.recovered(KioskFaultSource.PRINTER); "ส่งข้อมูลแล้ว กรุณาตรวจกระดาษที่เครื่องพิมพ์" }
                    catch (error: KioskPrinterException) { printerFault(error.state); error.message ?: "ไม่ทราบผลพิมพ์" }
                    catch (_: Exception) { printerFault(KioskPrinterState.UNKNOWN_PRINT); "ไม่ทราบผลพิมพ์ กรุณาตรวจกระดาษก่อนพิมพ์ซ้ำ" }
                    runOnUiThread { if (!isDestroyed && foreground && session.isCurrent(ticket, Screen.PRINTER)) status.text = result }
                }
            })
            column.addView(button("ลบการตั้งค่าเครื่องพิมพ์") {
                if (!foreground || !session.isCurrent(ticket, Screen.PRINTER)) return@button
                try {
                    printerStore.clear()
                    host.setText(""); port.setText("9100")
                    status.text = "ยังไม่ตั้งค่า"
                } catch (_: Exception) { printerStorageFault(); status.text = "ลบการตั้งค่าไม่ได้ กรุณาแจ้งผู้ดูแล" }
            })
            column.addView(button("กลับหน้าดูแลจอ") { if (session.isCurrent(ticket, Screen.PRINTER)) showMaintenance() })
        }
    }

    private fun printerFault(state: KioskPrinterState) =
        diagnostics.record(KioskFaultSource.PRINTER, KioskDiagnosticContract.codeForPrinter(state))
    private fun printerStorageFault() = diagnostics.record(KioskFaultSource.PRINTER, "KIOSK_STORAGE")

    private fun showRecovery(code: String, operatorView: Boolean = false) {
        val customerFacing = !operatorView && guestPresent()
        val customerEnglish = nativeGuest?.language() == "en"
        session.move(Screen.RECOVERY)
        maintenanceDeadline = 0L
        personalTestConsent = false
        destroyGuest()
        if (config != null) reviewGate.requireReview()
        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        if (customerFacing) {
            root.removeAllViews()
            root.setBackgroundColor(pageColor)
            window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or
                View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
            ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
                val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or
                    WindowInsetsCompat.Type.displayCutout())
                view.setPadding(0, bars.top, 0, bars.bottom)
                insets
            }
            val body = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                gravity = Gravity.CENTER
                setPadding(dp(24), dp(24), dp(24), dp(24))
                addView(label("BMS ORDER", 23f).apply {
                    setTypeface(typeface, android.graphics.Typeface.BOLD)
                    setTextColor(brandRed)
                })
                addView(label(if (customerEnglish) "Ordering is unavailable" else "จอสั่งอาหารยังไม่พร้อม", 25f).apply {
                    setTypeface(typeface, android.graphics.Typeface.BOLD)
                })
                addView(label(if (customerEnglish)
                    "Please ask staff. If you sent a request, staff should check it in POS before starting again."
                    else "กรุณาเรียกพนักงาน หากส่งคำขอไปแล้วให้พนักงานตรวจรายการใน POS ก่อนเริ่มใหม่", 17f))
                addView(button(if (customerEnglish) "Staff · device controls" else "พนักงาน · ดูแลจอ") {
                    showRecovery(code, operatorView = true)
                })
            }
            root.addView(body, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT))
            ViewCompat.requestApplyInsets(root)
            return
        }
        val recoveryText = when {
            code == "MAINTENANCE_LOCKED" && config == null ->
                "หน้าตั้งค่าถูกพักเมื่อออกจากแอป กลับมาตั้งค่าและตรวจร้านกับสาขาอีกครั้ง"
            code == "MAINTENANCE_LOCKED" ->
                "หน้าดูแลจอถูกพักเมื่อออกจากแอป ให้พนักงานตรวจคำขอใน POS ก่อนเปิดจอลูกค้าอีกครั้ง"
            else -> message(code) + "\nให้ IT/ผู้จัดการตรวจ device record, URL และ MDM"
        }
        panel(if (code == "MAINTENANCE_LOCKED") "การตั้งค่าถูกพักไว้" else "จอ Kiosk ยังไม่พร้อม",
            recoveryText) { column ->
            if (code == "MAINTENANCE_LOCKED" && config == null) {
                column.addView(stepRow("1", "เตรียมข้อมูลก่อนกลับมา", "คัดลอก URL และรหัสเครื่องจากช่องทางที่ได้รับ"))
                column.addView(stepRow("2", "ตั้งค่าและตรวจสาขา", "จอลูกค้ายังไม่เปิดจนกว่า server จะตรวจผ่าน"))
            }
            if (config != null) column.addView(button("ตรวจ POS ก่อนเริ่มจอใหม่") { showReview() })
            if (config == null) column.addView(button("กลับไปตั้งค่าเครื่อง") { showSetup() })
            else if (code in setOf("STORAGE", "REVOKED", "BINDING", "URL_UNAVAILABLE",
                    "WRONG_BRANCH", "PIN_CHANGED", "NO_PIN"))
                column.addView(button("จับคู่เครื่องใหม่", secondary = true) { showSetup() })
        }
    }

    private fun coverGuest(text: String, allowRetry: Boolean = true) {
        if (!guestPresent()) return
        guestCover?.let { root.removeView(it) }
        guestCover = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(pageColor)
            setPadding(dp(22), dp(22), dp(22), dp(22))
            val card = LinearLayout(this@KioskActivity).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(dp(20), dp(22), dp(20), dp(14))
                background = surface(Color.WHITE, borderColor, 18)
                addView(label("BMS Kiosk", 17f).apply {
                    setTextColor(brandRed)
                    setTypeface(typeface, android.graphics.Typeface.BOLD)
                })
                addView(label(if (text.startsWith("กำลัง")) "กำลังตรวจสอบจอ" else "จอ Kiosk ต้องการความช่วยเหลือ", 23f).apply {
                    setTypeface(typeface, android.graphics.Typeface.BOLD)
                })
                addView(label(text, 16f).apply {
                    setTextColor(mutedInk)
                    setLineSpacing(dp(3).toFloat(), 1f)
                }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(18) })
                if (allowRetry && guestPageState != GuestPageState.FAILED_AFTER_READY)
                    addView(button("ตรวจเครื่องอีกครั้ง") { verifySaved(false) })
                addView(button("พนักงาน · PIN ดูแลจอ", secondary = true) { confirmMaintenance() })
            }
            addView(card, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT))
        }
        root.addView(guestCover, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT))
    }

    private fun uncoverGuest() {
        guestCover?.let { root.removeView(it) }
        guestCover = null
    }

    private fun destroyGuest() {
        if (guestPresent()) reviewGate.onGuestDestroyed(guestPageState)
        guestCover = null
        guestPageState = GuestPageState.LOADING
        guestLoadEpoch += 1
        awaitingPageStart = false
        nativeGuest?.let { native ->
            native.stop()
            (native.view.parent as? ViewGroup)?.removeView(native.view)
        }
        nativeGuest = null
        guest?.let { web ->
            web.stopLoading()
            (web.parent as? ViewGroup)?.removeView(web)
            web.destroy()
            WebStorage.getInstance().deleteAllData()
        }
        guest = null
    }

    private fun message(code: String): String = when (code) {
        "STORAGE" -> "อ่านข้อมูลเครื่องที่เข้ารหัสไม่ได้ ต้อง revoke/rotate และจับคู่ใหม่"
        "DPC_REQUIRED" -> "MDM/DPC ยังไม่อนุญาต lock task; ห้ามเปิดจอให้ลูกค้า"
        "SETUP_INTERRUPTED" -> "กลับมาตั้งค่าได้เลย ข้อมูลที่กรอกก่อนออกจากแอปถูกล้างเพื่อความปลอดภัย"
        "MAINTENANCE_LOCKED" -> "หน้าดูแลจอถูกล็อกหลังแอปออกจาก foreground กรุณาตรวจเครื่องอีกครั้ง"
        "REVOKED" -> "รหัสเครื่องถูกเพิกถอน"
        "WRONG_BRANCH" -> "URL กับเครื่องเป็นคนละสาขา"
        "PIN_CHANGED" -> "PIN ดูแลจอเปลี่ยนแล้ว"
        "NO_PIN" -> "เครื่องนี้ยังไม่ได้ตั้ง PIN ดูแลจอ ให้ผู้ดูแลเปิดรายการเครื่อง Kiosk ของสาขานี้ในหลังบ้าน กด ‘ตั้ง PIN’ สำหรับเครื่องที่ใช้รหัสนี้ แล้วกรอก URL และรหัสเครื่องอีกครั้ง"
        "URL_UNAVAILABLE" -> "URL สาขาถูกปิดหรือหมุนแล้ว"
        "LOCKED" -> "PIN ถูกล็อกชั่วคราว"
        "INVALID_PIN" -> "PIN ไม่ถูกต้อง"
        "RATE_LIMITED" -> "ส่งคำขอถี่เกินไป กรุณารอ"
        "REDIS_UNAVAILABLE" -> "ตรวจการจำกัดคำขอไม่ได้"
        "NETWORK" -> "เครือข่ายขัดข้อง"
        "DNS_ERROR" -> "หาเซิร์ฟเวอร์ไม่พบ ตรวจ Wi-Fi และ DNS ของเครื่อง แล้วลองอีกครั้ง"
        "TIMEOUT" -> "BMS ตอบช้าเกินไป กรุณาลองใหม่"
        "TLS_ERROR" -> "ตรวจใบรับรอง HTTPS ไม่ผ่าน กรุณาให้ IT ตรวจเครือข่าย"
        "SERVER" -> "BMS ยังตอบไม่ได้"
        "INVALID_RESPONSE" -> "ข้อมูลตอบกลับจาก BMS ไม่ถูกต้อง ให้ IT ตรวจ URL และเวอร์ชันแอปก่อนลองใหม่"
        "REDIRECT" -> "BMS ส่งต่อไป URL อื่น ให้ IT ตรวจ URL และการตั้งค่าเซิร์ฟเวอร์"
        "AUTHENTICATION" -> "BMS ขอการยืนยันตัวตนจากจอลูกค้า ให้ IT ตรวจ URL และการตั้งค่าเซิร์ฟเวอร์"
        "PERMISSION" -> "BMS ไม่อนุญาตคำขอจากจอนี้ ให้ IT ตรวจสิทธิ์และการตั้งค่าเซิร์ฟเวอร์"
        "INVALID_INPUT" -> "URL หรือรหัสเครื่องไม่ถูกต้อง"
        else -> "ตรวจสอบ Kiosk ไม่สำเร็จ ($code)"
    }

    private fun <T> runTask(ticket: Long, expected: Screen, source: KioskFaultSource, work: () -> T,
                            success: (T) -> Unit, failure: (String) -> Unit) {
        worker.execute {
            val startedAt = SystemClock.elapsedRealtime()
            try {
                val result = work()
                runOnUiThread { if (!isDestroyed && session.isCurrent(ticket, expected)) {
                    diagnostics.recovered(source)
                    if (source == KioskFaultSource.DEVICE) diagnostics.deviceVerified()
                    success(result)
                } }
            } catch (error: KioskApiError) {
                val durationMs = SystemClock.elapsedRealtime() - startedAt
                runOnUiThread { if (!isDestroyed && session.isCurrent(ticket, expected)) {
                    diagnostics.recordApiError(source, error, durationMs)
                    failure(error.code)
                } }
            } catch (_: Exception) {
                runOnUiThread { if (!isDestroyed && session.isCurrent(ticket, expected)) {
                    diagnostics.record(source, "KIOSK_UNKNOWN_ERROR")
                    failure("SERVER")
                } }
            }
        }
    }

    private companion object { val configLock = Any() }
}
