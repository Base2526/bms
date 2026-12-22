package com.jachoei.bms.kiosk

import android.content.Intent
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** Debug-only bundled fixture: run with emulator network disabled. */
@RunWith(AndroidJUnit4::class)
class DemoKioskOfflineInstrumentedTest {
    private fun findWebView(view: View): WebView? {
        if (view is WebView) return view
        if (view is ViewGroup) for (index in 0 until view.childCount)
            findWebView(view.getChildAt(index))?.let { return it }
        return null
    }

    @Test fun bundledMenuRendersWithoutNetwork() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        val listed = context.assets.open("demo-site/manifest.txt").bufferedReader().use { it.readLines() }
        val staticPaths = listed.filter { it.startsWith("/_next/static/") }
        assertTrue("page must include bundled scripts and styles", staticPaths.size >= 15)
        for (path in staticPaths) {
            context.assets.open("demo-site/web-static/${path.removePrefix("/_next/static/")}").use {
                assertTrue("missing asset: $path", it.read() != -1)
            }
        }
        val activity = instrumentation.startActivitySync(Intent(context, DemoKioskActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) as DemoKioskActivity
        try {
            instrumentation.waitForIdleSync()
            val guest = requireNotNull(findWebView(activity.window.decorView)) {
                "offline demo must open the bundled page"
            }
            var networkBlocked = false
            var pageOrigin = ""
            activity.runOnUiThread {
                networkBlocked = guest.settings.blockNetworkLoads
                pageOrigin = android.net.Uri.parse(guest.url).let { "${it.scheme}://${it.host}" }
            }
            instrumentation.waitForIdleSync()
            assertTrue("the guest must not load remote resources", networkBlocked)
            var rendered = false
            for (attempt in 0 until 40) {
                val done = CountDownLatch(1)
                activity.runOnUiThread {
                    guest.evaluateJavascript(
                        "document.body.innerText.includes('Fixture') && document.body.innerText.includes('ข้าวผัด')",
                    ) { result -> rendered = result == "true"; done.countDown() }
                }
                // A fresh emulator may need extra time to start the WebView renderer.
                assertTrue("WebView did not answer JavaScript", done.await(
                    if (attempt == 0) 10 else 2, TimeUnit.SECONDS,
                ))
                if (rendered) break
                SystemClock.sleep(250)
            }
            assertTrue("synthetic menu must render from the bundled fixture", rendered)
            assertEquals("https://appassets.androidplatform.net", pageOrigin)
        } finally {
            activity.runOnUiThread { activity.finish() }
            instrumentation.waitForIdleSync()
        }
    }
}
