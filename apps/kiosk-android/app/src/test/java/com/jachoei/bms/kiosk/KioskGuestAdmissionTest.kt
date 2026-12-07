package com.jachoei.bms.kiosk

import org.junit.Assert.assertEquals
import org.junit.Test

class KioskGuestAdmissionTest {
    @Test fun releaseAlwaysRequiresDeviceOwner() {
        assertEquals(GuestAdmission.BLOCKED, guestAdmission(false, false, true))
        assertEquals(GuestAdmission.MANAGED, guestAdmission(false, true, false))
    }

    @Test fun personalTestRequiresDebugAndExplicitConsent() {
        assertEquals(GuestAdmission.BLOCKED, guestAdmission(true, false, false))
        assertEquals(GuestAdmission.PERSONAL_TEST, guestAdmission(true, false, true))
        assertEquals(GuestAdmission.MANAGED, guestAdmission(true, true, true))
    }
}
