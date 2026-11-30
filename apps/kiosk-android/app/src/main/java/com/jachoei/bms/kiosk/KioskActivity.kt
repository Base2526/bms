package com.jachoei.bms.kiosk

import android.annotation.SuppressLint
import android.app.ActivityManager
import android.app.AlertDialog
import android.app.admin.DevicePolicyManager
import android.content.Context
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.text.InputType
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
import java.io.ByteArrayInputStream
import java.util.concurrent.Executors

/** Native device shell. The Web service owns every proposal, price, POS action and receipt. */
class KioskActivity : ComponentActivity() {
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
    private lateinit var root: FrameLayout
    private var config: KioskConfig? = null
    @Volatile private var guest: WebView? = null // shouldInterceptRequest also runs off the UI thread.
    private var guestCover: View? = null
    private var guestPageState = GuestPageState.LOADING
    private var guestLoadEpoch = 0L
    private var awaitingPageStart = false
    private var maintenanceDeadline = 0L
    private var foreground = false
    private var pendingResumeCheck = false

    private val heartbeat = object : Runnable {
        override fun run() {
            if (session.screen == Screen.GUEST && foreground && guest != null)
                verifySaved(false, coverWhileChecking = false)
            handler.postDelayed(this, 15_000)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        store = SecureConfigStore(this, allowedOrigins)
        root = FrameLayout(this).apply { setBackgroundColor(Color.WHITE) }
        setContentView(root)
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() { /* No guest history or OS exit. */ }
        })
        try {
            config = store.read()
            reviewGate.onColdStart(config != null)
            if (config == null) showSetup() else showReview()
        } catch (_: KioskConfigError) {
            showRecovery("STORAGE")
        }
        handler.postDelayed(heartbeat, 15_000)
    }

    override fun onResume() {
        super.onResume()
        foreground = true
        if (pendingResumeCheck && config != null) {
            pendingResumeCheck = false
            verifySaved(guest == null)
        } else if (session.screen == Screen.GUEST && guest != null) verifySaved(false)
    }

    override fun onPause() {
        foreground = false
        printerDiscovery.stop()
        if (lockMaintenanceOnPause(session.screen, maintenanceDeadline, guest != null)) {
            if (config != null) reviewGate.requireReview()
            showRecovery("MAINTENANCE_LOCKED")
        }
        if (config != null && (session.screen == Screen.GUEST || session.screen == Screen.VERIFYING))
            pendingResumeCheck = true
        if (guest != null) coverGuest("กำลังตรวจสอบเครื่อง…")
        super.onPause()
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        printerDiscovery.stop()
        destroyGuest()
        worker.shutdownNow()
        super.onDestroy()
    }

    private fun label(value: String, size: Float = 18f): TextView = TextView(this).apply {
        text = value
        textSize = size
        setTextColor(Color.rgb(35, 40, 48))
        setPadding(0, 8, 0, 8)
    }

    private fun button(value: String, action: () -> Unit): Button = Button(this).apply {
        text = value
        setOnClickListener { action() }
    }

    private fun field(hintText: String, secret: Boolean = false): EditText = EditText(this).apply {
        hint = hintText
        inputType = if (secret) InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            else InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
        setSingleLine(true)
        if (secret) { isLongClickable = false; setTextIsSelectable(false) }
    }

    private fun panel(title: String, message: String = "", content: (LinearLayout) -> Unit = {}) {
        root.removeAllViews()
        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(32, 40, 32, 32)
            addView(label(title, 27f))
            if (message.isNotBlank()) addView(label(message, 16f))
            content(this)
        }
        val scroll = ScrollView(this).apply { addView(column) }
        root.addView(scroll, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT))
    }

    private fun showSetup(error: String = "", fromMaintenance: Boolean = false) {
        val screenTicket = session.move(Screen.SETUP)
        destroyGuest()
        if (!fromMaintenance) maintenanceDeadline = 0L
        panel("ตั้งค่า BMS Kiosk", if (error.isBlank())
            "ผู้ติดตั้งกรอก URL สาขาและรหัสเครื่องที่แสดงครั้งเดียว" else message(error)) { column ->
            val urlInput = field("https://…/kiosk/…")
            val credentialInput = field("รหัสเครื่อง bmsk_…", true)
            column.addView(urlInput)
            column.addView(credentialInput)
            column.addView(button("ตรวจสอบร้านและสาขา") {
                if (!foreground || !session.isCurrent(screenTicket, Screen.SETUP)) return@button
                if (fromMaintenance && SystemClock.elapsedRealtime() >= maintenanceDeadline) {
                    verifySaved(true); return@button
                }
                val parsed = KioskUrlPolicy.parse(urlInput.text.toString(), allowedOrigins)
                val token = credentialInput.text.toString()
                if (parsed == null || !KioskUrlPolicy.validCredential(token)) {
                    showSetup("INVALID_INPUT", fromMaintenance)
                    return@button
                }
                credentialInput.text.clear()
                val ticket = session.move(Screen.VERIFYING)
                panel("กำลังตรวจสอบ", "ตรวจ URL, เครื่อง และ PIN กับ BMS…")
                runTask(ticket, Screen.VERIFYING, {
                    val status = api.status(parsed, token)
                    if (!status.pinConfigured) throw KioskApiError("NO_PIN")
                    val binding = api.bind(parsed, token, status.pinVersion)
                    val public = api.publicMenu(parsed)
                    if (status.branch != binding || binding != public) throw KioskApiError("BINDING")
                    Pair(KioskConfig(parsed.value, token, status.pinVersion), binding)
                }, { (proposal, branch) ->
                    showSetupConfirmation(proposal, branch, fromMaintenance)
                }, { code -> showSetup(code, fromMaintenance) })
            })
            if (config != null) column.addView(button("ยกเลิกและกลับจอลูกค้า") { verifySaved(true) })
        }
    }

    private fun showSetupConfirmation(proposal: KioskConfig, branch: BranchIdentity,
                                      fromMaintenance: Boolean) {
        val screenTicket = session.move(Screen.SETUP)
        panel("ยืนยันสาขาก่อนบันทึก", "ร้าน: ${branch.storeName}\nสาขา: ${branch.locationName}\n" +
            "ตรวจว่าตรงกับจอเครื่องนี้ ไม่แสดงรหัสเครื่องซ้ำ") { column ->
            column.addView(button("ตรงกับสาขานี้ — บันทึก") {
                if (!foreground || !session.isCurrent(screenTicket, Screen.SETUP)) return@button
                if (fromMaintenance && SystemClock.elapsedRealtime() >= maintenanceDeadline) {
                    verifySaved(true); return@button
                }
                try {
                    if (config != proposal) printerStore.clear() // A new pairing must not retain another branch's printer.
                    store.write(proposal)
                    config = proposal
                    maintenanceDeadline = 0L
                    showReview()
                } catch (_: Exception) { showRecovery("STORAGE") }
            })
            column.addView(button("ยกเลิก") { showSetup(fromMaintenance = fromMaintenance) })
        }
    }

    private fun verifySaved(freshGuest: Boolean, coverWhileChecking: Boolean = true) {
        printerDiscovery.stop()
        if (freshGuest && guest != null) destroyGuest()
        if (reviewGate.required) { showReview(); return }
        if (freshGuest) maintenanceDeadline = 0L
        val saved = config ?: run { showSetup(); return }
        val parsed = KioskUrlPolicy.parse(saved.url, allowedOrigins) ?: run { showRecovery("BINDING"); return }
        val existing = !freshGuest && guest != null
        val ticket = session.move(Screen.VERIFYING)
        when (verificationPresentation(existing, coverWhileChecking)) {
            VerificationPresentation.KEEP_VISIBLE -> Unit
            VerificationPresentation.KEEP_COVERED -> coverGuest("กำลังตรวจสอบเครื่อง…")
            VerificationPresentation.REPLACE_WITH_PANEL -> {
                destroyGuest()
                panel("กำลังตรวจสอบเครื่อง", "ตรวจสิทธิ์เครื่องและ URL กับ BMS…")
            }
        }
        runTask(ticket, Screen.VERIFYING, {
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
                        } catch (_: Exception) { showRecovery("PAGE_UNAVAILABLE") }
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
        if (!dpm.isLockTaskPermitted(packageName)) { showRecovery("DPC_REQUIRED"); return }
        try { startLockTask() } catch (_: Exception) { showRecovery("DPC_REQUIRED"); return }
        val am = getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        if (am.lockTaskModeState != ActivityManager.LOCK_TASK_MODE_LOCKED) {
            showRecovery("DPC_REQUIRED"); return
        }
        session.move(Screen.GUEST)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or
            View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
        root.removeAllViews()
        val bound = url.value
        val web = try { WebView(this) } catch (_: Exception) {
            showRecovery("PAGE_UNAVAILABLE"); return
        }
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
                    runOnUiThread { if (guest === web) showRecovery("NAVIGATION") }
                    return true
                }
                return !GuestNavigationPolicy.allowResource(target, url)
            }
            override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest): WebResourceResponse? =
                if (guest === web && GuestNavigationPolicy.allowResource(request.url.toString(), url)) null else WebResourceResponse(
                    "text/plain", "UTF-8", ByteArrayInputStream(byteArrayOf()))
            override fun onPageStarted(view: WebView?, target: String?, favicon: android.graphics.Bitmap?) {
                if (guest === web && (target == null || !GuestNavigationPolicy.allowTopLevel(target, url))) {
                    view?.stopLoading(); showRecovery("NAVIGATION")
                } else if (guest === web && guestPageState == GuestPageState.READY) {
                    view?.stopLoading()
                    showRecovery("PAGE_UNAVAILABLE")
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
                    coverGuest("ใบรับรอง HTTPS ไม่ถูกต้อง กรุณาเรียกพนักงาน")
                }
            }
            override fun onReceivedHttpError(view: WebView?, request: WebResourceRequest,
                                             response: android.webkit.WebResourceResponse) {
                if (guest !== web || !request.isForMainFrame) return
                if (response.statusCode == 410) showRecovery("URL_UNAVAILABLE")
                else if (response.statusCode >= 400) {
                    guestPageState = guestPageState.onMainFrameFailure()
                    coverGuest("หน้า Kiosk ใช้งานไม่ได้ กรุณาเรียกพนักงาน")
                }
            }
            override fun onReceivedError(view: WebView?, request: WebResourceRequest,
                                         error: android.webkit.WebResourceError?) {
                if (guest === web && request.isForMainFrame) {
                    guestPageState = guestPageState.onMainFrameFailure()
                    coverGuest("เครือข่ายขัดข้อง กรุณาเรียกพนักงาน")
                }
            }
            override fun onRenderProcessGone(view: WebView?, detail: android.webkit.RenderProcessGoneDetail?): Boolean {
                if (guest === web) showRecovery("PAGE_UNAVAILABLE")
                return true
            }
        }
        root.addView(web, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT))
        val staff = button("พนักงาน") { confirmMaintenance() }
        root.addView(staff, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.END))
        coverGuest("กำลังเปิดเมนู…", allowRetry = false)
        try { web.loadUrl(bound) } catch (_: Exception) { showRecovery("PAGE_UNAVAILABLE") }
        scheduleGuestLoadTimeout(web, guestLoadEpoch)
    }

    private fun scheduleGuestLoadTimeout(web: WebView, epoch: Long) {
        handler.postDelayed({
            if (guest === web && guestLoadEpoch == epoch && guestPageState == GuestPageState.LOADING) {
                guestPageState = GuestPageState.FAILED_INITIAL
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
                    if (session.screen == Screen.GUEST && foreground) uncoverGuest()
                } else if (attempt < 20) {
                    handler.postDelayed({ checkVisibleGuestContent(web, epoch, attempt + 1) }, 500)
                } else {
                    guestPageState = GuestPageState.FAILED_INITIAL
                    coverGuest("หน้า Kiosk ว่างเปล่า กรุณาเรียกพนักงาน")
                }
            }
        } catch (_: Exception) { showRecovery("PAGE_UNAVAILABLE") }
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
        maintenanceDeadline = 0L
        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        panel("ตรวจคำขอใน POS ก่อนเปิดจอ", (if (error.isBlank()) "" else "${message(error)}\n") +
            "แอปเริ่มใหม่หรือจอลูกค้าถูกล้างหลังเคยใช้งาน " +
            "ผลส่งคำขอเดิมอาจไม่แน่ชัด\nให้พนักงานเปิด POS ของสาขานี้ ตรวจรายการรอรับและรายการล่าสุด " +
            "ก่อนให้ลูกค้าเริ่มคำขอใหม่") { column ->
            val acknowledged = CheckBox(this).apply {
                text = getString(R.string.kiosk_pos_review_acknowledgement)
            }
            val continueButton = button("ยืนยันด้วย PIN ดูแลจอ") {
                if (!foreground || !session.isCurrent(screenTicket, Screen.REVIEW)) return@button
                if (acknowledged.isChecked) {
                    reviewGate.acknowledgePosReview()
                    showPin(afterReview = true)
                }
            }.apply { isEnabled = false }
            acknowledged.setOnCheckedChangeListener { _, checked -> continueButton.isEnabled = checked }
            column.addView(acknowledged)
            column.addView(continueButton)
        }
    }

    private fun showPin(error: String = "", afterReview: Boolean = false) {
        if (afterReview && !reviewGate.required) { showReview(); return }
        val screenTicket = session.move(Screen.PIN)
        destroyGuest()
        panel("PIN ดูแลจอ", if (error.isBlank()) "ตรวจ PIN กับ server ทุกครั้ง" else message(error)) { column ->
            val pin = field("PIN ดูแลจอ", true)
            pin.inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
            column.addView(pin)
            column.addView(button("ตรวจ PIN") {
                if (!foreground || !session.isCurrent(screenTicket, Screen.PIN)) return@button
                val value = pin.text.toString()
                pin.text.clear()
                val saved = config ?: run { showRecovery("STORAGE"); return@button }
                val parsed = KioskUrlPolicy.parse(saved.url, allowedOrigins) ?: run { showRecovery("BINDING"); return@button }
                if (!Regex("[0-9]{6,8}").matches(value)) {
                    if (afterReview) showReview("INVALID_PIN") else showPin("INVALID_PIN")
                    return@button
                }
                val ticket = session.move(Screen.VERIFYING)
                panel("กำลังตรวจ PIN")
                runTask(ticket, Screen.VERIFYING, { api.verifyPin(parsed, saved.credential, value) },
                    { version ->
                        if (version != saved.pinVersion) showRecovery("PIN_CHANGED")
                        else if (afterReview) {
                            if (reviewGate.completeAfterVerifiedPin()) verifySaved(true)
                            else showReview()
                        } else showMaintenance()
                    }, { code ->
                        if (code == "REVOKED") showRecovery(code)
                        else if (afterReview) showReview(code)
                        else showPin(code)
                    })
            })
            column.addView(button(if (afterReview) "กลับหน้าตรวจ POS" else "กลับจอลูกค้า") {
                if (afterReview) showReview() else verifySaved(true)
            })
        }
    }

    private fun showMaintenance() {
        printerDiscovery.stop()
        maintenanceDeadline = SystemClock.elapsedRealtime() + 120_000
        session.move(Screen.MAINTENANCE)
        val saved = config ?: run { showRecovery("STORAGE"); return }
        panel("ดูแลจอ", "สาขาที่ผูก: ${KioskUrlPolicy.masked(saved.url)}\nหมดสิทธิ์ใน 2 นาที") { column ->
            column.addView(button("กลับจอลูกค้า") { verifySaved(true) })
            column.addView(button("เปลี่ยน URL / รหัสเครื่อง") {
                if (SystemClock.elapsedRealtime() > maintenanceDeadline) verifySaved(true)
                else showSetup(fromMaintenance = true)
            })
            column.addView(button("ตั้งค่าเครื่องพิมพ์ใบเสร็จ") { showPrinterSettings() })
        }
        handler.postDelayed({
            if (maintenanceDeadline > 0L && session.screen in setOf(Screen.MAINTENANCE, Screen.PRINTER, Screen.SETUP, Screen.VERIFYING) &&
                SystemClock.elapsedRealtime() >= maintenanceDeadline)
                verifySaved(true)
        }, 120_000)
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
                    val result = try { lanPrinter.check(proposal); null }
                    catch (error: KioskPrinterException) { error.message ?: "เชื่อมต่อไม่ได้" }
                    catch (_: Exception) { "เชื่อมต่อไม่ได้" }
                    runOnUiThread {
                        if (!isDestroyed && foreground && session.isCurrent(ticket, Screen.PRINTER)) {
                            if (result == null) {
                                try { printerStore.write(proposal); status.text = "พร้อม · บันทึกเครื่องพิมพ์แล้ว" }
                                catch (_: Exception) { status.text = "เครื่องพิมพ์พร้อม แต่บันทึกการตั้งค่าไม่ได้" }
                            } else status.text = result
                        }
                    }
                }
            })
            column.addView(button("พิมพ์ใบทดสอบ") {
                if (!foreground || !session.isCurrent(ticket, Screen.PRINTER)) return@button
                val current = printerStore.read()
                if (current == null) { status.text = "ตรวจและบันทึกเครื่องพิมพ์ก่อน"; return@button }
                if (KioskPrinterConfig.parse(host.text.toString(), port.text.toString(), width) != current) {
                    status.text = "ข้อมูลบนจอเปลี่ยนแล้ว กรุณาตรวจและบันทึกก่อนพิมพ์ทดสอบ"
                    return@button
                }
                status.text = "กำลังส่งใบทดสอบ…"
                worker.execute {
                    val result = try { lanPrinter.printTest(current); "ส่งข้อมูลแล้ว กรุณาตรวจกระดาษที่เครื่องพิมพ์" }
                    catch (error: KioskPrinterException) { error.message ?: "ไม่ทราบผลพิมพ์" }
                    catch (_: Exception) { "ไม่ทราบผลพิมพ์ กรุณาตรวจกระดาษก่อนพิมพ์ซ้ำ" }
                    runOnUiThread { if (!isDestroyed && foreground && session.isCurrent(ticket, Screen.PRINTER)) status.text = result }
                }
            })
            column.addView(button("ลบการตั้งค่าเครื่องพิมพ์") {
                if (!foreground || !session.isCurrent(ticket, Screen.PRINTER)) return@button
                try {
                    printerStore.clear()
                    host.setText(""); port.setText("9100")
                    status.text = "ยังไม่ตั้งค่า"
                } catch (_: Exception) { status.text = "ลบการตั้งค่าไม่ได้ กรุณาแจ้งผู้ดูแล" }
            })
            column.addView(button("กลับหน้าดูแลจอ") { if (session.isCurrent(ticket, Screen.PRINTER)) showMaintenance() })
        }
    }

    private fun showRecovery(code: String) {
        session.move(Screen.RECOVERY)
        maintenanceDeadline = 0L
        destroyGuest()
        if (config != null) reviewGate.requireReview()
        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        panel("จอ Kiosk ยังไม่พร้อม", message(code) + "\nให้ IT/ผู้จัดการตรวจ device record, URL และ MDM") { column ->
            if (config != null) column.addView(button("ตรวจ POS ก่อนเริ่มจอใหม่") { showReview() })
            if (config == null || code in setOf("STORAGE", "REVOKED", "BINDING", "URL_UNAVAILABLE",
                    "WRONG_BRANCH", "PIN_CHANGED", "NO_PIN"))
                column.addView(button("จับคู่ใหม่หลัง revoke/rotate เครื่องเดิม") { showSetup() })
        }
    }

    private fun coverGuest(text: String, allowRetry: Boolean = true) {
        if (guest == null) return
        guestCover?.let { root.removeView(it) }
        guestCover = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.WHITE)
            setPadding(32, 32, 32, 32)
            addView(label(text, 22f))
            if (allowRetry && guestPageState != GuestPageState.FAILED_AFTER_READY)
                addView(button("ตรวจเครื่องอีกครั้ง") { verifySaved(false) })
            addView(button("พนักงาน: PIN ดูแลจอ") { confirmMaintenance() })
        }
        root.addView(guestCover, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT))
    }

    private fun uncoverGuest() {
        guestCover?.let { root.removeView(it) }
        guestCover = null
    }

    private fun destroyGuest() {
        if (guest != null) reviewGate.onGuestDestroyed(guestPageState)
        guestCover = null
        guestPageState = GuestPageState.LOADING
        guestLoadEpoch += 1
        awaitingPageStart = false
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
        "MAINTENANCE_LOCKED" -> "หน้าดูแลจอถูกล็อกหลังแอปออกจาก foreground กรุณาตรวจเครื่องอีกครั้ง"
        "REVOKED" -> "รหัสเครื่องถูกเพิกถอน"
        "WRONG_BRANCH" -> "URL กับเครื่องเป็นคนละสาขา"
        "PIN_CHANGED" -> "PIN ดูแลจอเปลี่ยนแล้ว"
        "NO_PIN" -> "ยังไม่ได้ตั้ง PIN ดูแลจอ"
        "URL_UNAVAILABLE" -> "URL สาขาถูกปิดหรือหมุนแล้ว"
        "LOCKED" -> "PIN ถูกล็อกชั่วคราว"
        "INVALID_PIN" -> "PIN ไม่ถูกต้อง"
        "RATE_LIMITED" -> "ส่งคำขอถี่เกินไป กรุณารอ"
        "REDIS_UNAVAILABLE" -> "ตรวจการจำกัดคำขอไม่ได้"
        "NETWORK" -> "เครือข่ายขัดข้อง"
        "TIMEOUT" -> "BMS ตอบช้าเกินไป กรุณาลองใหม่"
        "TLS_ERROR" -> "ตรวจใบรับรอง HTTPS ไม่ผ่าน กรุณาให้ IT ตรวจเครือข่าย"
        "SERVER" -> "BMS ยังตอบไม่ได้"
        "INVALID_INPUT" -> "URL หรือรหัสเครื่องไม่ถูกต้อง"
        else -> "ตรวจสอบ Kiosk ไม่สำเร็จ ($code)"
    }

    private fun <T> runTask(ticket: Long, expected: Screen, work: () -> T,
                            success: (T) -> Unit, failure: (String) -> Unit) {
        worker.execute {
            try {
                val result = work()
                runOnUiThread { if (!isDestroyed && session.isCurrent(ticket, expected)) success(result) }
            } catch (error: KioskApiError) {
                runOnUiThread { if (!isDestroyed && session.isCurrent(ticket, expected)) failure(error.code) }
            } catch (_: Exception) {
                runOnUiThread { if (!isDestroyed && session.isCurrent(ticket, expected)) failure("SERVER") }
            }
        }
    }
}
