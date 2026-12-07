package com.jachoei.bms.kiosk

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo

/** DNS-SD advertises only some raw TCP printers; manual IPv4 entry remains available. */
class KioskPrinterDiscovery(context: Context) {
    private val manager = context.getSystemService(Context.NSD_SERVICE) as NsdManager
    private var listener: NsdManager.DiscoveryListener? = null

    fun start(found: (String, KioskPrinterConfig) -> Unit, failed: () -> Unit) {
        stop()
        val current = object : NsdManager.DiscoveryListener {
            override fun onDiscoveryStarted(serviceType: String) = Unit
            override fun onServiceFound(service: NsdServiceInfo) {
                val discoveryListener = this
                try { manager.resolveService(service, object : NsdManager.ResolveListener {
                    override fun onResolveFailed(info: NsdServiceInfo, errorCode: Int) = Unit
                    override fun onServiceResolved(info: NsdServiceInfo) {
                        if (listener !== discoveryListener) return
                        val host = info.host?.hostAddress ?: return
                        val config = KioskPrinterConfig.parse(host, info.port.toString(), 80) ?: return
                        found(info.serviceName, config)
                    }
                }) } catch (_: Exception) { /* Discovery is advisory; manual IPv4 remains. */ }
            }
            override fun onServiceLost(service: NsdServiceInfo) = Unit
            override fun onDiscoveryStopped(serviceType: String) = Unit
            override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) { failed(); stop() }
            override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) = Unit
        }
        listener = current
        try { manager.discoverServices("_pdl-datastream._tcp.", NsdManager.PROTOCOL_DNS_SD, current) }
        catch (_: Exception) { listener = null; failed() }
    }

    fun stop() {
        val current = listener ?: return
        listener = null
        try { manager.stopServiceDiscovery(current) } catch (_: Exception) { /* May not have started. */ }
    }
}
