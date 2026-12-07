package com.jachoei.bms.kiosk

import org.junit.Assert.*
import org.junit.Test

class KioskUrlPolicyTest {
    private val token = "A".repeat(43)
    private val good = "https://bms.jachoei.com/kiosk/$token"

    @Test fun acceptsOnlyCanonicalBranchUrl() {
        val parsed = KioskUrlPolicy.parse(good)
        assertEquals(token, parsed?.publicToken)
        assertEquals("https://bms.jachoei.com", parsed?.origin)
        val retail = KioskUrlPolicy.parse("https://bms.jachoei.com/retail-kiosk/$token")
        assertEquals("retail", retail?.workflow)
        assertEquals("retail-kiosk", retail?.apiStem)
        for (value in listOf(
            "http://bms.jachoei.com/kiosk/$token", "https://evil.example/kiosk/$token",
            "https://bms.jachoei.com:443/kiosk/$token", "https://user@bms.jachoei.com/kiosk/$token",
            "$good?next=/pos", "$good#fragment", "$good/", "$good ",
            "https://bms.jachoei.com/pos", "https://bms.jachoei.com/kiosk/%41${"A".repeat(42)}",
            "https://bms.jachoei.com/kiosk/${"A".repeat(42)}"
        )) assertNull(value, KioskUrlPolicy.parse(value))
    }

    @Test fun deviceCredentialIsDistinctFromPublicUrlToken() {
        assertTrue(KioskUrlPolicy.validCredential("bmsk_$token"))
        assertFalse(KioskUrlPolicy.validCredential(token))
        assertFalse(KioskUrlPolicy.validCredential("bmsk_${"A".repeat(42)}"))
        assertEquals("https://bms.jachoei.com/kiosk/••••", KioskUrlPolicy.masked(good))
    }

    @Test fun debugStagingOriginIsExplicitAndStillRequiresHttps() {
        val staging = "https://staging.example.test/kiosk/$token"
        assertNull(KioskUrlPolicy.parse(staging))
        assertNotNull(KioskUrlPolicy.parse(staging,
            KioskUrlPolicy.originsForBuild("https://staging.example.test")))
        assertNull(KioskUrlPolicy.parse("http://staging.example.test/kiosk/$token",
            KioskUrlPolicy.originsForBuild("http://staging.example.test")))
    }
}
