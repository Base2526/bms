package com.jachoei.bms.kiosk

import java.net.URI

/** Defense in depth; server authorization remains authoritative for every route. */
object GuestNavigationPolicy {
    fun allowTopLevel(target: String, bound: KioskUrl): Boolean = target == bound.value

    /** The SSL callback has no main-frame flag; a failed image must not lock a working cart. */
    fun coverForSslError(errorUrl: String?, currentPageUrl: String?, bound: KioskUrl): Boolean =
        errorUrl.isNullOrBlank() || errorUrl == bound.value || errorUrl == currentPageUrl

    private val staffRoutes = listOf("/pos", "/admin", "/api/pos", "/api/admin", "/graphql")
    private fun isStaffRoute(path: String): Boolean = staffRoutes.any {
        path == it || path.startsWith("$it/")
    }

    fun allowResource(target: String, bound: KioskUrl): Boolean {
        val uri = try { URI(target) } catch (_: Exception) { return false }
        if (uri.scheme != "https" || uri.rawAuthority == null || uri.rawUserInfo != null ||
            "${uri.scheme}://${uri.rawAuthority}" != bound.origin) return false
        val raw = uri.rawPath ?: return false
        val decoded = uri.path ?: return false
        if (raw.contains('\\') || decoded.contains('\\') || decoded.any { it.code < 32 }) return false
        val normalized = try {
            URI(null, null, decoded.replace(Regex("/+"), "/"), null).normalize().path
        }
        catch (_: Exception) { return false }
        if (isStaffRoute(decoded) || isStaffRoute(normalized)) return false
        // Product gallery images are public files. Keep this allowance narrower
        // than the generic file API, which also serves private staff documents.
        if (normalized == "/api/files" || normalized.startsWith("/api/files/"))
            return decoded == normalized && uri.rawQuery == null &&
                Regex("/api/files/[1-9][0-9]*").matches(normalized)
        if (normalized == "/api/bms" || normalized.startsWith("/api/bms/")) {
            val publicApi = "/api/bms/${bound.apiStem}/${bound.publicToken}"
            return decoded == normalized && (normalized == publicApi ||
                (bound.workflow == "restaurant" && normalized.startsWith("$publicApi/attract/")))
        }
        // The customer page uses only the two API families above. Every other API
        // (GraphQL at /api/graphql, auth, public retail, cron, ...) stays unreachable.
        if (normalized == "/api" || normalized.startsWith("/api/")) return false
        return true
    }
}
