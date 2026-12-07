package com.jachoei.bms.kiosk

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import android.util.AtomicFile
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/** Run only against the isolated .debug application on a disposable test device. */
@RunWith(AndroidJUnit4::class)
class SecureConfigStoreInstrumentedTest {
    @Test fun keystoreRoundTripAndTamperFailClosed() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val config = KioskConfig("https://bms.jachoei.com/kiosk/${"A".repeat(43)}",
            "bmsk_${"B".repeat(43)}", "12345678-1234-4123-8123-123456789abc")
        val store = SecureConfigStore(context)
        store.write(config)
        assertEquals(config, store.read())
        val file = File(context.noBackupFilesDir, "kiosk-config.aesgcm")
        AtomicFile(file).startWrite().use { it.write("interrupted".toByteArray()) }
        assertEquals("an incomplete atomic write must preserve the last config", config, store.read())
        val ciphertext = file.readBytes()
        assertFalse(String(ciphertext, Charsets.UTF_8).contains(config.credential))
        ciphertext[ciphertext.lastIndex] = (ciphertext.last().toInt() xor 1).toByte()
        file.writeBytes(ciphertext)
        try { store.read(); fail("tampered config must fail") }
        catch (_: KioskConfigError) { /* expected */ }
        file.delete()
    }
}
