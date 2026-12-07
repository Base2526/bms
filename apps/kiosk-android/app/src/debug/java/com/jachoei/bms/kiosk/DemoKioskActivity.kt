package com.jachoei.bms.kiosk

import android.annotation.SuppressLint
import android.graphics.Color
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import java.io.ByteArrayInputStream

/** Debug APK only: the real guest page and synthetic API are bundled in this APK. */
class DemoKioskActivity : ComponentActivity() {
    private val origin = "https://appassets.androidplatform.net"
    private val token = "A".repeat(43)
    private val pageUrl get() = "$origin/kiosk/$token"
    private lateinit var root: LinearLayout
    private var web: WebView? = null
    private var allowedPaths = emptySet<String>()
    private val handler = Handler(Looper.getMainLooper())

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = true
            isAppearanceLightNavigationBars = true
        }
        root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.WHITE)
        }
        setContentView(root)
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or
                WindowInsetsCompat.Type.displayCutout())
            view.setPadding(0, bars.top, 0, bars.bottom)
            insets
        }
        ViewCompat.requestApplyInsets(root)
        root.addView(TextView(this).apply {
            text = "โหมดทดลอง · ไม่ส่งออเดอร์จริง"
            textSize = 13f
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.rgb(160, 20, 32))
            gravity = Gravity.CENTER
            setPadding(8, 8, 8, 8)
        }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT))
        allowedPaths = try {
            assets.open("demo-site/manifest.txt").bufferedReader().use { it.readLines().toSet() }
        } catch (_: Exception) { emptySet() }
        if (allowedPaths.contains("/kiosk/$token") && allowedPaths.contains("/demo-fixture.js"))
            openDemo()
        else showUnavailable()
    }

    private fun localPath(target: String): String? {
        val uri = runCatching { android.net.Uri.parse(target) }.getOrNull() ?: return null
        if (uri.scheme != "https" || uri.host != "appassets.androidplatform.net" ||
            uri.port != -1 || uri.userInfo != null) return null
        val path = uri.path ?: return null
        return path.takeIf { it in allowedPaths }
    }

    private fun assetResponse(path: String): WebResourceResponse {
        val file = when {
            path == "/kiosk/$token" -> "index.html"
            path.startsWith("/_next/static/") -> path.replaceFirst("/_next/static/", "web-static/")
            else -> path.removePrefix("/")
        }
        val mime = when {
            file.endsWith(".html") -> "text/html"
            file.endsWith(".js") -> "application/javascript"
            file.endsWith(".css") -> "text/css"
            file.endsWith(".ico") -> "image/x-icon"
            else -> "application/octet-stream"
        }
        return try {
            WebResourceResponse(mime, "UTF-8", assets.open("demo-site/$file"))
        } catch (_: Exception) { deniedResponse() }
    }

    private fun deniedResponse() = WebResourceResponse("text/plain", "UTF-8", 403,
        "Offline demo only", emptyMap(), ByteArrayInputStream(byteArrayOf()))

    @SuppressLint("SetJavaScriptEnabled") // Bundled Next.js page requires JS; no native bridge is installed.
    private fun openDemo() {
        val old = web
        root.removeViews(1, root.childCount - 1)
        old?.destroy()
        val guest = WebView(this)
        web = guest
        guest.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            blockNetworkLoads = true
            cacheMode = WebSettings.LOAD_NO_CACHE
            allowFileAccess = false
            allowContentAccess = false
            allowFileAccessFromFileURLs = false
            allowUniversalAccessFromFileURLs = false
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(false)
            mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW
        }
        CookieManager.getInstance().setAcceptCookie(false)
        CookieManager.getInstance().setAcceptThirdPartyCookies(guest, false)
        guest.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest): Boolean =
                (request.isForMainFrame && request.url.toString() != pageUrl) ||
                    localPath(request.url.toString()) == null

            override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest): WebResourceResponse =
                localPath(request.url.toString())?.let(::assetResponse) ?: deniedResponse()

            override fun onPageStarted(view: WebView?, target: String?, favicon: android.graphics.Bitmap?) {
                if (web === guest && target != pageUrl) {
                    guest.stopLoading()
                    showUnavailable()
                }
            }

            override fun onPageFinished(view: WebView?, target: String?) {
                if (web !== guest || target != pageUrl) return
                handler.postDelayed({
                    if (web === guest) guest.evaluateJavascript(
                        "document.body.innerText.includes('Fixture')", { ready ->
                            if (web === guest && ready != "true") showUnavailable()
                        })
                }, 15_000)
            }

            override fun onReceivedError(view: WebView?, request: WebResourceRequest,
                error: android.webkit.WebResourceError?) {
                if (request.isForMainFrame && web === guest) showUnavailable()
            }

            override fun onReceivedHttpError(view: WebView?, request: WebResourceRequest,
                response: WebResourceResponse) {
                if (request.isForMainFrame && response.statusCode >= 400 && web === guest)
                    showUnavailable()
            }

            override fun onRenderProcessGone(view: WebView?,
                detail: android.webkit.RenderProcessGoneDetail?): Boolean {
                if (web === guest) showUnavailable()
                return true
            }
        }
        root.addView(guest, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        guest.loadUrl(pageUrl)
    }

    private fun showUnavailable() {
        val old = web
        web = null
        root.removeViews(1, root.childCount - 1)
        old?.destroy()
        root.addView(LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(24, 24, 24, 24)
            addView(TextView(this@DemoKioskActivity).apply {
                text = "เมนูทดลองในแอปโหลดไม่ได้\nกรุณาลองเปิดแอปอีกครั้ง"
                textSize = 18f
                gravity = Gravity.CENTER
            })
            addView(Button(this@DemoKioskActivity).apply {
                text = "ลองอีกครั้ง"
                setOnClickListener { openDemo() }
            })
        }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        root.removeViews(1, root.childCount - 1)
        web?.destroy()
        web = null
        super.onDestroy()
    }
}
