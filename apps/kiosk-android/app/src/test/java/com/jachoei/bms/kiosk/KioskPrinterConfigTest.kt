package com.jachoei.bms.kiosk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class KioskPrinterConfigTest {
    @Test fun acceptsOnlyBoundedLocalRawTcpPreferences() {
        assertEquals(KioskPrinterConfig("192.168.1.20", 9100, 80),
            KioskPrinterConfig.parse(" 192.168.1.20 ", "9100", 80))
        assertEquals(384, KioskPrinterConfig.parse("10.0.0.2", "9100", 58)?.dots)
        for (host in listOf("printer.local", "8.8.8.8", "127.0.0.1", "192.168.01.2", "192.168.1.999", ""))
            assertNull(KioskPrinterConfig.parse(host, "9100", 80))
        assertNull(KioskPrinterConfig.parse("172.16.0.1", "80", 80))
        assertNull(KioskPrinterConfig.parse("172.16.0.1", "9100", 72))
    }
}
