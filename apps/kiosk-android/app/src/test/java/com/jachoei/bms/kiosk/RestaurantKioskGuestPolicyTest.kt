package com.jachoei.bms.kiosk

import org.junit.Assert.*
import org.junit.Test

class RestaurantKioskGuestPolicyTest {
    @Test fun uncertainFailuresKeepTheOriginalPayloadAndKey() {
        listOf("NETWORK", "DNS_ERROR", "TLS_ERROR", "TIMEOUT", "SERVER",
            "RATE_LIMITED", "REDIS_UNAVAILABLE", "INVALID_RESPONSE").forEach {
            assertFalse("$it must retain the attempt", isDefiniteKioskSubmitRejection(it))
        }
        assertTrue(isDefiniteKioskSubmitRejection("REJECTED"))
        assertTrue(isDefiniteKioskSubmitRejection("PAUSED"))
        assertTrue(isDefiniteKioskSubmitRejection("QUOTE_CHANGED"))
    }

    @Test fun staleAmountDisappearsWhenServerStatusOrReadinessFails() {
        assertEquals("READY", visibleKioskPaymentState("READY", null, "READY", null))
        assertNull(visibleKioskPaymentState("READY", "TIMEOUT", "READY", null))
        assertNull(visibleKioskPaymentState("READY", null, "PAUSED", null))
        assertNull(visibleKioskPaymentState("READY", null, "READY", "SERVER"))
        assertEquals("COUNTER_ONLY", visibleKioskPaymentState("COUNTER_ONLY", null, "PAUSED", null))
        assertEquals("PAID", visibleKioskPaymentState("PAID", null, "PAUSED", null))
        assertNull(visibleKioskPaymentState("PAID", "NETWORK", "READY", null))
    }
}
