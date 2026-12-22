package com.jachoei.bms.kiosk

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.TextView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.Executors
import java.io.File

/** Tests a native failure surface only; it does not simulate a catalog, proposal or POS flow. */
@RunWith(AndroidJUnit4::class)
class RestaurantKioskGuestErrorInstrumentedTest {
    private fun find(view: View, predicate: (View) -> Boolean): View? {
        if (predicate(view)) return view
        if (view is ViewGroup) for (i in 0 until view.childCount)
            find(view.getChildAt(i), predicate)?.let { return it }
        return null
    }

    @Test fun serverFailureShowsRetryAndBilingualStaffHelpWithoutBlankScreen() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        val activity = instrumentation.startActivitySync(Intent(context, KioskActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) as KioskActivity
        val worker = Executors.newSingleThreadExecutor()
        val attempts = KioskAttemptStore(context).also { it.clear() }
        val token = "x".repeat(43)
        val url = KioskUrl("https://fixture.invalid/kiosk/$token", "https://fixture.invalid", token)
        val guest = RestaurantKioskGuest(activity, url, worker, attempts, {}, {},
            RestaurantKioskApi(object : KioskTransport {
                override fun request(url: String, method: String, credential: String?, body: String?) =
                    HttpReply(503, "{}")
            }))
        try {
            activity.runOnUiThread { activity.setContentView(guest.view); guest.start() }
            var retry: Button? = null
            for (i in 0 until 30) {
                instrumentation.waitForIdleSync()
                retry = find(guest.view) { it is Button && it.text.toString() == "ลองอีกครั้ง" } as? Button
                if (retry != null) break
                SystemClock.sleep(100)
            }
            assertNotNull("server error should have a retry action", retry)
            assertNotNull(find(guest.view) {
                it is TextView && it.text.toString().contains("ระบบร้านขัดข้อง")
            })
            assertNotNull(find(guest.view) {
                it is Button && it.text.toString() == "เรียกพนักงาน"
            })
            activity.runOnUiThread {
                val bitmap = Bitmap.createBitmap(guest.view.width, guest.view.height, Bitmap.Config.ARGB_8888)
                guest.view.draw(Canvas(bitmap))
                File(context.getExternalFilesDir(null), "native-server-error-th.png").outputStream().use {
                    bitmap.compress(Bitmap.CompressFormat.PNG, 100, it)
                }
            }
            instrumentation.waitForIdleSync()
            val language = find(guest.view) { it is Button && it.text.toString() == "EN" } as Button
            activity.runOnUiThread { language.performClick() }
            instrumentation.waitForIdleSync()
            assertNotNull(find(guest.view) { it is Button && it.text.toString() == "Retry" })
            assertNotNull(find(guest.view) { it is TextView && it.text.toString().contains("system is unavailable") })
            activity.runOnUiThread {
                val bitmap = Bitmap.createBitmap(guest.view.width, guest.view.height, Bitmap.Config.ARGB_8888)
                guest.view.draw(Canvas(bitmap))
                File(context.getExternalFilesDir(null), "native-server-error-en.png").outputStream().use {
                    bitmap.compress(Bitmap.CompressFormat.PNG, 100, it)
                }
            }
            instrumentation.waitForIdleSync()
        } finally {
            activity.runOnUiThread { guest.stop(); activity.finish() }
            instrumentation.waitForIdleSync()
            worker.shutdownNow(); attempts.clear()
        }
    }
}
