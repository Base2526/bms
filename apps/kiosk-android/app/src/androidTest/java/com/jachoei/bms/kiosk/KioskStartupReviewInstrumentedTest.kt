package com.jachoei.bms.kiosk

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.app.admin.DevicePolicyManager
import android.net.ConnectivityManager
import android.graphics.Rect
import android.text.method.PasswordTransformationMethod
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.InputMethodManager
import android.webkit.WebView
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.ScrollView
import android.widget.TextView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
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
            var pin: EditText? = null
            var acknowledgement: CheckBox? = null
            var personalTest: CheckBox? = null
            var open: Button? = null
            walk(root) { view ->
                if (view is EditText && view.contentDescription == "PIN ดูแลจอ") pin = view
                if (view is CheckBox && view.text.toString().contains("ฉันตรวจรายการใน POS"))
                    acknowledgement = view
                if (view is CheckBox && view.text.toString().contains("ทดสอบบนเครื่องส่วนตัว"))
                    personalTest = view
                if (view is Button && view.text.toString() == "ตรวจ PIN และเปิดจอลูกค้า") open = view
                false
            }
            assertNotNull(pin)
            assertNotNull(acknowledgement)
            assertNotNull(open)
            assertFalse(open!!.isEnabled)
            activity.runOnUiThread { acknowledgement!!.performClick() }
            instrumentation.waitForIdleSync()
            val hasDpc = (context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager)
                .isLockTaskPermitted(context.packageName)
            if (!hasDpc) {
                assertNotNull(personalTest)
                assertFalse("a personal test needs a separate acknowledgement", open!!.isEnabled)
                activity.runOnUiThread { personalTest!!.performClick() }
                instrumentation.waitForIdleSync()
            }
            assertTrue(open!!.isEnabled)
            assertFalse(walk(root) { it is WebView })
        } finally {
            activity.runOnUiThread { activity.finish() }
            instrumentation.waitForIdleSync()
            file.delete()
        }
    }

    @Test fun firstPairingPastesDeviceCredentialOnlyOnExplicitTap() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        val file = File(context.noBackupFilesDir, "kiosk-config.aesgcm")
        file.delete()
        val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        val credential = "bmsk_${"C".repeat(43)}"
        clipboard.setPrimaryClip(ClipData.newPlainText("device credential", credential))
        val activity = instrumentation.startActivitySync(Intent(context, KioskActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) as KioskActivity
        try {
            instrumentation.waitForIdleSync()
            val root = activity.window.decorView
            var paste: Button? = null
            var input: EditText? = null
            walk(root) { view ->
                if (view is Button && view.text.toString() == "วาง") paste = view
                if (view is EditText && view.contentDescription == "รหัสเครื่อง") input = view
                false
            }
            assertNotNull(paste)
            assertNotNull(input)
            assertEquals("bmsk_…", input!!.hint.toString())
            assertEquals("credential and Paste must share one row", input!!.top, paste!!.top)
            assertEquals("credential and Paste must share one row", input!!.bottom, paste!!.bottom)
            assertTrue(paste!!.width >= 44 * context.resources.displayMetrics.density)
            assertTrue(input!!.width > 0)
            assertTrue(paste!!.right <= (paste!!.parent as ViewGroup).width)
            assertEquals("", input!!.text.toString())
            activity.runOnUiThread { paste!!.performClick() }
            instrumentation.waitForIdleSync()
            assertEquals(credential, input!!.text.toString())
            assertTrue("device credential must be masked", input!!.transformationMethod is PasswordTransformationMethod)
            assertFalse(walk(root) { it is WebView })
        } finally {
            activity.runOnUiThread { activity.finish() }
            instrumentation.waitForIdleSync()
            clipboard.setPrimaryClip(ClipData.newPlainText("", ""))
            file.delete()
        }
    }

    @Test fun returningFromAnotherAppRestartsUnpairedSetupWithoutRecoveryStep() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        val file = File(context.noBackupFilesDir, "kiosk-config.aesgcm")
        file.delete()
        val activity = instrumentation.startActivitySync(Intent(context, KioskActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) as KioskActivity
        try {
            instrumentation.waitForIdleSync()
            var credential: EditText? = null
            walk(activity.window.decorView) { view ->
                if (view is EditText && view.contentDescription == "รหัสเครื่อง") credential = view
                false
            }
            assertNotNull(credential)
            activity.runOnUiThread { credential!!.setText("bmsk_${"D".repeat(43)}") }
            instrumentation.waitForIdleSync()
            activity.runOnUiThread {
                instrumentation.callActivityOnPause(activity)
                instrumentation.callActivityOnResume(activity)
            }
            instrumentation.waitForIdleSync()
            val root = activity.window.decorView
            var freshCredential: EditText? = null
            walk(root) { view ->
                if (view is EditText && view.contentDescription == "รหัสเครื่อง") freshCredential = view
                false
            }
            assertNotNull(freshCredential)
            assertEquals("", freshCredential!!.text.toString())
            assertTrue(walk(root) { it is TextView && it.text.toString().contains("กลับมาตั้งค่าได้เลย") })
            assertFalse(walk(root) { it is TextView && it.text.toString().contains("การตั้งค่าถูกพักไว้") })
            assertFalse(walk(root) { it is WebView })
        } finally {
            activity.runOnUiThread { activity.finish() }
            instrumentation.waitForIdleSync()
            file.delete()
        }
    }

    @Test fun setupRespectsStatusBarAndScrollsAboveKeyboard() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        val file = File(context.noBackupFilesDir, "kiosk-config.aesgcm")
        file.delete()
        val activity = instrumentation.startActivitySync(Intent(context, KioskActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) as KioskActivity
        try {
            instrumentation.waitForIdleSync()
            val root = activity.window.decorView
            var scroll: ScrollView? = null
            var credential: EditText? = null
            var action: Button? = null
            walk(root) { view ->
                if (view is ScrollView) scroll = view
                if (view is EditText && view.contentDescription == "รหัสเครื่อง") credential = view
                if (view is Button && view.text.toString() == "ตรวจสอบร้านและสาขา") action = view
                false
            }
            assertNotNull(scroll)
            assertNotNull(credential)
            assertNotNull(action)
            val bars = ViewCompat.getRootWindowInsets(scroll!!)
                ?.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            assertNotNull(bars)
            assertTrue("operator header must clear the status bar", scroll!!.paddingTop >= bars!!.top)
            val ime = activity.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
            activity.runOnUiThread {
                credential!!.requestFocus()
                ime.showSoftInput(credential, InputMethodManager.SHOW_IMPLICIT)
            }
            for (attempt in 0 until 20) {
                instrumentation.waitForIdleSync()
                if (ViewCompat.getRootWindowInsets(scroll!!)?.isVisible(WindowInsetsCompat.Type.ime()) == true) break
                Thread.sleep(150)
            }
            val keyboardInsets = ViewCompat.getRootWindowInsets(scroll!!)
            assertTrue("test emulator must show its keyboard", keyboardInsets!!.isVisible(WindowInsetsCompat.Type.ime()))
            val keyboardBottom = keyboardInsets.getInsets(WindowInsetsCompat.Type.ime()).bottom
            assertTrue("scroll must reserve keyboard height", scroll!!.paddingBottom >= keyboardBottom)
            activity.runOnUiThread { scroll!!.scrollTo(0, scroll!!.getChildAt(0).height) }
            instrumentation.waitForIdleSync()
            val buttonRect = Rect()
            assertTrue("action must remain reachable above keyboard", action!!.getGlobalVisibleRect(buttonRect))
            val scrollRect = Rect()
            scroll!!.getGlobalVisibleRect(scrollRect)
            assertTrue(buttonRect.bottom <= scrollRect.bottom - scroll!!.paddingBottom + 4)
        } finally {
            activity.runOnUiThread { activity.finish() }
            instrumentation.waitForIdleSync()
            file.delete()
        }
    }

    @Test fun offlinePairingKeepsEnteredFieldsForRetry() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        val connectivity = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        assumeTrue("run this case with network disabled on a disposable emulator", connectivity.activeNetwork == null)
        val file = File(context.noBackupFilesDir, "kiosk-config.aesgcm")
        file.delete()
        val activity = instrumentation.startActivitySync(Intent(context, KioskActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) as KioskActivity
        try {
            instrumentation.waitForIdleSync()
            var url: EditText? = null
            var credential: EditText? = null
            var action: Button? = null
            walk(activity.window.decorView) { view ->
                if (view is EditText && view.contentDescription == "URL จอลูกค้า") url = view
                if (view is EditText && view.contentDescription == "รหัสเครื่อง") credential = view
                if (view is Button && view.text.toString() == "ตรวจสอบร้านและสาขา") action = view
                false
            }
            assertNotNull(url)
            assertNotNull(credential)
            assertNotNull(action)
            val fixtureUrl = "https://bms.jachoei.com/kiosk/${"A".repeat(43)}"
            val fixtureCredential = "bmsk_${"B".repeat(43)}"
            activity.runOnUiThread {
                url!!.setText(fixtureUrl)
                credential!!.setText(fixtureCredential)
                action!!.performClick()
            }
            instrumentation.waitForIdleSync()
            assertEquals(fixtureUrl, url!!.text.toString())
            assertEquals(fixtureCredential, credential!!.text.toString())
            assertTrue(walk(activity.window.decorView) {
                it is TextView && it.text.toString().contains("เปิด Wi-Fi")
            })
            assertFalse(walk(activity.window.decorView) { it is WebView })
        } finally {
            activity.runOnUiThread { activity.finish() }
            instrumentation.waitForIdleSync()
            file.delete()
        }
    }
}
