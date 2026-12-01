package com.jachoei.bms.kiosk

/** Only a definite server rejection permits dropping a frozen submit attempt. */
fun isDefiniteKioskSubmitRejection(code: String): Boolean =
    code == "REJECTED" || code == "PAUSED" || code == "QUOTE_CHANGED"

/** A POS amount must not stay actionable after readiness or private status becomes unknown. */
fun visibleKioskPaymentState(state: String?, statusError: String?, readiness: String?,
    menuError: String?): String? = when {
    statusError != null -> null
    state == "READY" && (readiness != "READY" || menuError != null) -> null
    else -> state
}
