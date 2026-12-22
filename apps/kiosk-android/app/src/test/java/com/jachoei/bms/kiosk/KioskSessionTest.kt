package com.jachoei.bms.kiosk

import org.junit.Assert.*
import org.junit.Test

class KioskSessionTest {
    @Test fun heartbeatKeepsCustomerRendererAndCartVisible() {
        assertEquals(VerificationPresentation.KEEP_VISIBLE, verificationPresentation(true, false))
        assertEquals(VerificationPresentation.KEEP_COVERED, verificationPresentation(true, true))
        assertEquals(VerificationPresentation.REPLACE_WITH_PANEL, verificationPresentation(false, false))
    }

    @Test fun failedPageNeedsDifferentRecoveryBeforeAndAfterCustomerUse() {
        val beforeUse = GuestPageState.LOADING.onMainFrameFailure()
        assertEquals(ValidatedPageAction.RELOAD_INITIAL, beforeUse.afterDeviceValidation())
        val afterUse = GuestPageState.READY.onMainFrameFailure()
        assertEquals(ValidatedPageAction.STAFF_REVIEW, afterUse.afterDeviceValidation())
        assertEquals(ValidatedPageAction.REVEAL, GuestPageState.READY.afterDeviceValidation())
        assertEquals(ValidatedPageAction.WAIT_FOR_LOAD, GuestPageState.LOADING.afterDeviceValidation())
    }

    @Test fun maintenancePrivilegeLocksWhenAppLeavesForeground() {
        assertTrue(lockMaintenanceOnPause(Screen.MAINTENANCE, 120_000L))
        assertTrue(lockMaintenanceOnPause(Screen.SETUP, 120_000L))
        assertTrue(lockMaintenanceOnPause(Screen.VERIFYING, 120_000L))
        assertFalse(lockMaintenanceOnPause(Screen.GUEST, 120_000L))
        assertTrue(lockMaintenanceOnPause(Screen.SETUP, 0L))
        assertTrue(lockMaintenanceOnPause(Screen.PIN, 0L))
        assertTrue(lockMaintenanceOnPause(Screen.REVIEW, 0L))
        assertTrue(lockMaintenanceOnPause(Screen.VERIFYING, 0L, guestPresent = false))
        assertFalse(lockMaintenanceOnPause(Screen.VERIFYING, 0L, guestPresent = true))
    }

    @Test fun lateVerificationCannotReopenGuestAfterPinOrRecovery() {
        val session = KioskSession()
        val verify = session.move(Screen.VERIFYING)
        assertTrue(session.isCurrent(verify, Screen.VERIFYING))
        session.move(Screen.PIN)
        assertFalse(session.isCurrent(verify, Screen.VERIFYING))
        val pin = session.move(Screen.VERIFYING)
        session.move(Screen.RECOVERY)
        assertFalse(session.isCurrent(pin, Screen.VERIFYING))
    }

    @Test fun onlyLatestSetupProposalMayCommit() {
        val session = KioskSession()
        val first = session.move(Screen.VERIFYING)
        session.move(Screen.SETUP)
        val second = session.move(Screen.VERIFYING)
        assertFalse(session.isCurrent(first, Screen.VERIFYING))
        assertTrue(session.isCurrent(second, Screen.VERIFYING))
    }

    @Test fun savedConfigRequiresReviewAfterEveryColdStart() {
        val gate = KioskReviewGate()
        gate.onColdStart(hasSavedConfig = true)
        assertTrue(gate.required)
        assertFalse(gate.completeAfterVerifiedPin())
        gate.acknowledgePosReview()
        assertTrue(gate.completeAfterVerifiedPin())
        assertFalse(gate.required)
        val freshInstall = KioskReviewGate()
        freshInstall.onColdStart(hasSavedConfig = false)
        assertFalse(freshInstall.required)
        freshInstall.requireReview() // Saving the first pairing also needs operator review.
        assertTrue(freshInstall.required)
    }

    @Test fun discardingReadyGuestNeedsNewPosReview() {
        val gate = KioskReviewGate()
        gate.onGuestDestroyed(GuestPageState.LOADING)
        assertFalse(gate.required)
        gate.onGuestDestroyed(GuestPageState.FAILED_INITIAL)
        assertFalse(gate.required)
        gate.onGuestDestroyed(GuestPageState.READY)
        assertTrue(gate.required)
        gate.acknowledgePosReview()
        gate.requireReview() // A new recovery invalidates an older acknowledgement.
        assertFalse(gate.completeAfterVerifiedPin())
        gate.acknowledgePosReview()
        assertTrue(gate.completeAfterVerifiedPin())
        gate.onGuestDestroyed(GuestPageState.FAILED_AFTER_READY)
        assertTrue(gate.required)
    }
}
