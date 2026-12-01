package com.jachoei.bms.kiosk

import org.junit.Assert.assertEquals
import org.junit.Test

class KioskPrinterHealthTest {
    @Test fun refusesCoverPaperAndOfflineBeforePrinting() {
        assertEquals(KioskPrinterState.READY, kioskPrinterHealth(0x12, 0x12, 0x12))
        assertEquals(KioskPrinterState.COVER_OPEN, kioskPrinterHealth(0x12, 0x16, 0x12))
        assertEquals(KioskPrinterState.PAPER_OUT, kioskPrinterHealth(0x12, 0x12, 0x72))
        assertEquals(KioskPrinterState.OFFLINE, kioskPrinterHealth(0x5a, 0x12, 0x12))
    }
}
