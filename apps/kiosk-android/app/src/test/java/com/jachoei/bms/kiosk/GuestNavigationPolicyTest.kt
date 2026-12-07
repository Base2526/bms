package com.jachoei.bms.kiosk

import org.junit.Assert.*
import org.junit.Test

class GuestNavigationPolicyTest {
    private val url = KioskUrlPolicy.parse("https://bms.jachoei.com/kiosk/${"A".repeat(43)}")!!

    @Test fun retailGuestMayReachOnlyItsPublicProposalEndpoint() {
        val retail = KioskUrlPolicy.parse("https://bms.jachoei.com/retail-kiosk/${"A".repeat(43)}")!!
        assertTrue(GuestNavigationPolicy.allowResource(
            "${retail.origin}/api/bms/retail-kiosk/${retail.publicToken}", retail))
        assertFalse(GuestNavigationPolicy.allowResource(
            "${retail.origin}/api/bms/restaurant-kiosk/${retail.publicToken}", retail))
        assertFalse(GuestNavigationPolicy.allowResource(
            "${retail.origin}/api/bms/retail-kiosk-device", retail))
    }

    @Test fun guestTopLevelIsBoundToOneExactUrl() {
        assertTrue(GuestNavigationPolicy.allowTopLevel(url.value, url))
        for (target in listOf("${url.value}/", "${url.value}?next=/pos", "https://bms.jachoei.com/pos",
            "https://jachoei.com/kiosk/${"A".repeat(43)}", "intent://settings", "file:///etc/passwd"))
            assertFalse(target, GuestNavigationPolicy.allowTopLevel(target, url))
    }

    @Test fun resourcesCannotLeaveOriginOrReachStaffRoutes() {
        assertTrue(GuestNavigationPolicy.allowResource("${url.origin}/_next/static/chunk.js", url))
        assertTrue(GuestNavigationPolicy.allowResource("${url.origin}/api/bms/restaurant-kiosk/${url.publicToken}", url))
        assertTrue(GuestNavigationPolicy.allowResource("${url.origin}/api/bms/restaurant-kiosk/${url.publicToken}/attract/1", url))
        assertTrue(GuestNavigationPolicy.allowResource("${url.origin}/api/files/123", url))
        for (target in listOf("https://evil.example/logo.png", "http://bms.jachoei.com/logo.png",
            "${url.origin}/pos", "${url.origin}/pos/restaurant", "${url.origin}/admin",
            "${url.origin}/api/pos/sale", "${url.origin}/graphql", "${url.origin}/api/graphql",
            "${url.origin}/api/auth/session", "${url.origin}/api/public/retail-cart",
            "${url.origin}/api",
            "${url.origin}/%70os/restaurant", "${url.origin}/public/../pos",
            "${url.origin}/api/%70os/sale", "${url.origin}//admin",
            "${url.origin}/api/bms/restaurant-kiosk-device",
            "${url.origin}/api/bms/restaurant-kiosk-devices",
            "${url.origin}/api/bms/restaurant-kiosk/${"B".repeat(43)}",
            "${url.origin}/api/files/123/edit", "${url.origin}/api/files/abc",
            "${url.origin}/api/files/123?download=1",
            "content://provider/file",
            "file:///sdcard/image", "javascript:alert(1)"))
            assertFalse(target, GuestNavigationPolicy.allowResource(target, url))
    }

    @Test fun failedImageCertificateDoesNotLockWorkingGuest() {
        assertFalse(GuestNavigationPolicy.coverForSslError(
            "https://images.example.test/menu.png", url.value, url))
        assertFalse(GuestNavigationPolicy.coverForSslError(
            "${url.origin}/api/files/123", url.value, url))
        assertTrue(GuestNavigationPolicy.coverForSslError(url.value, url.value, url))
        assertTrue(GuestNavigationPolicy.coverForSslError(
            "https://other.example.test/redirect", "https://other.example.test/redirect", url))
        assertTrue(GuestNavigationPolicy.coverForSslError(null, url.value, url))
    }
}
