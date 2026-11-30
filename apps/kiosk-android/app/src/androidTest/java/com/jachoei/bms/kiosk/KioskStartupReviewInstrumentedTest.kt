package com.jachoei.bms.kiosk

import android.content.Intent
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import android.widget.TextView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/** Run only in the isolated .debug package on a disposable test device. */
@RunWith(AndroidJUnit4::class)
class KioskStartupReviewInstrumentedTest {
    private fun walk(view: View, visit: (View) -> Boolean): Boolean {
        if (visit(view)) return true
        if (view is ViewGroup) for (index in 0 until view.childCount)
            if (walk(view.getChildAt(index), visit)) return true
        return false
    }

    @Test fun savedConfigColdStartShowsReviewBeforeCreatingWebView() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        val file = File(context.noBackupFilesDir, "kiosk-config.aesgcm")
        val config = KioskConfig("https://bms.jachoei.com/kiosk/${"A".repeat(43)}",
            "bmsk_${"B".repeat(43)}", "12345678-1234-4123-8123-123456789abc")
        val activity = try {
            SecureConfigStore(context).write(config)
            instrumentation.startActivitySync(Intent(context, KioskActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) as KioskActivity
        } catch (error: Exception) {
            file.delete()
            throw error
        }
        try {
            instrumentation.waitForIdleSync()
            val root = activity.window.decorView
            assertTrue(walk(root) { it is TextView && it.text.toString().contains("ตรวจคำขอใน POS ก่อนเปิดจอ") })
            assertFalse(walk(root) { it is WebView })
        } finally {
            activity.runOnUiThread { activity.finish() }
            instrumentation.waitForIdleSync()
            file.delete()
        }
    }
}
