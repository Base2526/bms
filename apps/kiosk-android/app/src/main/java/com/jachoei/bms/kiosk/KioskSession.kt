package com.jachoei.bms.kiosk

enum class Screen { SETUP, VERIFYING, GUEST, REVIEW, PIN, MAINTENANCE, PRINTER, RECOVERY }
enum class VerificationPresentation { KEEP_VISIBLE, KEEP_COVERED, REPLACE_WITH_PANEL }

fun verificationPresentation(existingGuest: Boolean, coverWhileChecking: Boolean): VerificationPresentation =
    when {
        !existingGuest -> VerificationPresentation.REPLACE_WITH_PANEL
        coverWhileChecking -> VerificationPresentation.KEEP_COVERED
        else -> VerificationPresentation.KEEP_VISIBLE
    }

enum class GuestPageState { LOADING, READY, FAILED_INITIAL, FAILED_AFTER_READY }
enum class ValidatedPageAction { WAIT_FOR_LOAD, REVEAL, RELOAD_INITIAL, STAFF_REVIEW }

fun GuestPageState.onMainFrameFailure(): GuestPageState =
    if (this == GuestPageState.READY || this == GuestPageState.FAILED_AFTER_READY)
        GuestPageState.FAILED_AFTER_READY else GuestPageState.FAILED_INITIAL

fun GuestPageState.afterDeviceValidation(): ValidatedPageAction = when (this) {
    GuestPageState.LOADING -> ValidatedPageAction.WAIT_FOR_LOAD
    GuestPageState.READY -> ValidatedPageAction.REVEAL
    GuestPageState.FAILED_INITIAL -> ValidatedPageAction.RELOAD_INITIAL
    GuestPageState.FAILED_AFTER_READY -> ValidatedPageAction.STAFF_REVIEW
}

fun lockMaintenanceOnPause(screen: Screen, maintenanceDeadline: Long, guestPresent: Boolean = false): Boolean =
    screen in setOf(Screen.MAINTENANCE, Screen.PRINTER, Screen.SETUP, Screen.REVIEW, Screen.PIN) ||
        (screen == Screen.VERIFYING && (maintenanceDeadline > 0L || !guestPresent))

/** Review is an operator acknowledgement; only the API-verified PIN callback may complete it. */
class KioskReviewGate {
    var required = false
        private set
    private var acknowledged = false

    fun requireReview() {
        required = true
        acknowledged = false
    }
    fun onColdStart(hasSavedConfig: Boolean) { if (hasSavedConfig) requireReview() }
    fun onGuestDestroyed(pageState: GuestPageState) {
        if (pageState == GuestPageState.READY || pageState == GuestPageState.FAILED_AFTER_READY)
            requireReview()
    }
    fun acknowledgePosReview() { if (required) acknowledged = true }
    fun completeAfterVerifiedPin(): Boolean {
        if (!required || !acknowledged) return false
        required = false
        acknowledged = false
        return true
    }
}

/** Activity owns this on the main thread. Every screen transition invalidates older callbacks. */
class KioskSession {
    var screen = Screen.SETUP
        private set
    private var generation = 0L

    fun move(to: Screen): Long {
        screen = to
        generation += 1
        return generation
    }

    fun ticket(): Long = generation
    fun isCurrent(ticket: Long, expected: Screen): Boolean = ticket == generation && screen == expected
}
