package com.jachoei.bms.kiosk

import java.net.URI

data class KioskUrl(val value: String, val origin: String, val publicToken: String,
    val workflow: String = "restaurant") {
    val apiStem: String get() = if (workflow == "retail") "retail-kiosk" else "restaurant-kiosk"
}

object KioskUrlPolicy {
    val cloudOrigins = setOf("https://bms.jachoei.com", "https://jachoei.com")
    fun originsForBuild(debugOrigin: String): Set<String> =
        if (debugOrigin.isBlank()) cloudOrigins else cloudOrigins + debugOrigin
    private val token = Regex("[A-Za-z0-9_-]{43}")
    private val deviceToken = Regex("bmsk_[A-Za-z0-9_-]{43}")
    private val path = Regex("/(kiosk|retail-kiosk)/([A-Za-z0-9_-]{43})")

    fun parse(value: String, allowedOrigins: Set<String> = cloudOrigins): KioskUrl? {
        if (value.length > 2048 || value != value.trim()) return null
        val uri = try { URI(value) } catch (_: Exception) { return null }
        if (uri.scheme != "https" || uri.host == null || uri.rawUserInfo != null ||
            uri.rawQuery != null || uri.rawFragment != null || uri.rawAuthority == null) return null
        val origin = "${uri.scheme}://${uri.rawAuthority}"
        if (origin !in allowedOrigins) return null
        val match = path.matchEntire(uri.rawPath ?: "") ?: return null
        return KioskUrl(value, origin, match.groupValues[2],
            if (match.groupValues[1] == "retail-kiosk") "retail" else "restaurant")
    }

    fun validCredential(value: String) = deviceToken.matches(value)
    fun validPublicToken(value: String) = token.matches(value)
    fun masked(url: String): String = parse(url)?.let {
        "${it.origin}/${if (it.workflow == "retail") "retail-kiosk" else "kiosk"}/••••"
    } ?: "••••"
}
