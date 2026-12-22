package com.jachoei.bms.kiosk

/** A personal-phone trial never grants the production lock-task guarantee. */
enum class GuestAdmission { MANAGED, PERSONAL_TEST, BLOCKED }

fun guestAdmission(debugBuild: Boolean, deviceOwnerAllowsLockTask: Boolean,
                   explicitPersonalTestConsent: Boolean): GuestAdmission = when {
    deviceOwnerAllowsLockTask -> GuestAdmission.MANAGED
    debugBuild && explicitPersonalTestConsent -> GuestAdmission.PERSONAL_TEST
    else -> GuestAdmission.BLOCKED
}
