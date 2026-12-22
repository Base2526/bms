package com.jachoei.bms.kiosk

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

@RunWith(AndroidJUnit4::class)
class KioskAttemptStoreInstrumentedTest {
    @Test fun pendingAttemptIsEncryptedBoundToUrlAndSurvivesNewStoreInstance() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val store = KioskAttemptStore(context)
        store.clear()
        val url = "https://fixture.invalid/kiosk/${"a".repeat(43)}"
        val body = """{"action":"submit","idempotencyKey":"fixture-key-123","items":[]}"""
        try {
            store.write(KioskAttemptStore.Attempt(url, body, "fixture-key-123", null))
            assertEquals(body, KioskAttemptStore(context).read(url)?.body)
            assertNull(KioskAttemptStore(context).read("https://fixture.invalid/kiosk/${"b".repeat(43)}"))
            val raw = File(context.noBackupFilesDir, "kiosk-attempt.aesgcm").readBytes()
            assertFalse(raw.toString(Charsets.UTF_8).contains("fixture-key-123"))
            store.write(KioskAttemptStore.Attempt(url, body, "fixture-key-123",
                "11111111-1111-4111-8111-111111111111"))
            assertEquals("11111111-1111-4111-8111-111111111111",
                KioskAttemptStore(context).read(url)?.submissionId)
        } finally { store.clear() }
        assertNull(store.read(url))
    }
}
