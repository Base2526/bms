package com.jachoei.bms.kiosk

import android.content.Intent
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.Executors

/** Synthetic POS status verifies only the native privacy transition, never payment. */
@RunWith(AndroidJUnit4::class)
class RestaurantKioskIdlePrivacyInstrumentedTest {
    private fun visibleText(view: View): List<String> = when (view) {
        is ViewGroup -> (0 until view.childCount).flatMap { visibleText(view.getChildAt(it)) }
        is TextView -> listOf(view.text.toString())
        else -> emptyList()
    }

    @Test fun idleMasksKnownRequestAndRetainsEncryptedAttemptForStaff() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        val activity = instrumentation.startActivitySync(Intent(context, KioskActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) as KioskActivity
        val worker = Executors.newSingleThreadExecutor()
        val attempts = KioskAttemptStore(context).also { it.clear() }
        val token = "x".repeat(43)
        val url = KioskUrl("https://fixture.invalid/kiosk/$token", "https://fixture.invalid", token)
        val id = "12345678-1234-4234-8234-123456789abc"
        val key = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"
        attempts.write(KioskAttemptStore.Attempt(url.value,
            """{"action":"submit","idempotencyKey":"$key"}""", key, id))
        val guest = RestaurantKioskGuest(activity, url, worker, attempts, {}, {},
            RestaurantKioskApi(object : KioskTransport {
                override fun request(url: String, method: String, credential: String?, body: String?) =
                    if (body?.contains("\"action\":\"status\"") == true)
                        HttpReply(200, """{"status":"ACCEPTED","payment":{"state":"PAID","pickupNumber":"A007","pickupStatus":"READY"}}""")
                    else HttpReply(503, "{}")
            }))
        try {
            activity.runOnUiThread { activity.setContentView(guest.view); guest.start() }
            var before = emptyList<String>()
            for (i in 0 until 30) {
                instrumentation.waitForIdleSync()
                before = visibleText(guest.view)
                if (before.any { it.contains("A007") }) break
                SystemClock.sleep(100)
            }
            assertTrue("fixture must display a paid queue before idle", before.any { it.contains("A007") })
            assertTrue(before.any { it.contains("12345678") })
            activity.runOnUiThread { guest.onIdleTimeout() }
            instrumentation.waitForIdleSync()
            val after = visibleText(guest.view)
            assertTrue(after.any { it.contains("จอพัก") })
            assertFalse(after.any { it.contains("A007") || it.contains("12345678") })
            assertEquals(key, attempts.read(url.value)?.key)
            assertEquals(id, attempts.read(url.value)?.submissionId)
        } finally {
            activity.runOnUiThread { guest.stop(); activity.finish() }
            instrumentation.waitForIdleSync()
            worker.shutdownNow(); attempts.clear()
        }
    }
}
