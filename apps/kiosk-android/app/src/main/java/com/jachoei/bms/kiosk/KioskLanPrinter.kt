package com.jachoei.bms.kiosk

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.MultiFormatWriter
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.InetSocketAddress
import java.net.Socket
import java.net.SocketTimeoutException

enum class KioskPrinterState { READY, COVER_OPEN, PAPER_OUT, OFFLINE, UNAVAILABLE, TIMEOUT, UNKNOWN_PRINT }
class KioskPrinterException(val state: KioskPrinterState, message: String) : IOException(message)

fun kioskPrinterHealth(online: Int, cause: Int, paper: Int): KioskPrinterState = when {
    cause and 0x04 != 0 -> KioskPrinterState.COVER_OPEN
    paper and 0x60 != 0 || cause and 0x20 != 0 -> KioskPrinterState.PAPER_OUT
    online and 0x68 != 0 || cause and 0x48 != 0 -> KioskPrinterState.OFFLINE
    else -> KioskPrinterState.READY
}

/** Only a verified local ESC/POS raw TCP printer is usable; TCP connect alone is not readiness. */
class KioskLanPrinter {
    private fun statusByte(socket: Socket, kind: Int): Int {
        socket.getOutputStream().write(byteArrayOf(0x10, 0x04, kind.toByte()))
        socket.getOutputStream().flush()
        repeat(16) {
            val value = socket.getInputStream().read()
            if (value < 0) throw KioskPrinterException(KioskPrinterState.UNAVAILABLE, "เครื่องพิมพ์ปิดการเชื่อมต่อ")
            if (value and 0x93 == 0x12) return value
        }
        throw KioskPrinterException(KioskPrinterState.UNAVAILABLE, "เครื่องพิมพ์ไม่ตอบสถานะ ESC/POS")
    }

    private fun health(socket: Socket) {
        val online = statusByte(socket, 1)
        val cause = statusByte(socket, 2)
        val paper = statusByte(socket, 4)
        when (kioskPrinterHealth(online, cause, paper)) {
            KioskPrinterState.COVER_OPEN -> throw KioskPrinterException(KioskPrinterState.COVER_OPEN, "ฝาเครื่องพิมพ์เปิดอยู่")
            KioskPrinterState.PAPER_OUT -> throw KioskPrinterException(KioskPrinterState.PAPER_OUT, "กระดาษเครื่องพิมพ์หมด")
            KioskPrinterState.OFFLINE -> throw KioskPrinterException(KioskPrinterState.OFFLINE, "เครื่องพิมพ์ออฟไลน์หรือมีข้อผิดพลาด")
            else -> Unit
        }
    }

    private fun <T> connected(config: KioskPrinterConfig, action: (Socket) -> T): T = try {
        Socket().use { socket ->
            socket.connect(InetSocketAddress(config.host, config.port), 5000)
            socket.soTimeout = 4000
            health(socket)
            action(socket)
        }
    } catch (error: KioskPrinterException) { throw error }
      catch (error: IOException) { throw KioskPrinterException(
          if (error is SocketTimeoutException) KioskPrinterState.TIMEOUT else KioskPrinterState.UNAVAILABLE,
          "เชื่อมต่อเครื่องพิมพ์ไม่ได้ ตรวจ IP, Wi-Fi/LAN และสิทธิ์เครือข่าย") }

    fun check(config: KioskPrinterConfig): KioskPrinterState = connected(config) { KioskPrinterState.READY }

    fun printTest(config: KioskPrinterConfig) {
        val bytes = testPage(config)
        var started = false
        try { connected(config) { socket ->
            try {
                val output = socket.getOutputStream()
                for (offset in bytes.indices step 4096) {
                    started = true
                    output.write(bytes, offset, minOf(4096, bytes.size - offset))
                }
                output.flush()
            } catch (_: IOException) {
                throw KioskPrinterException(KioskPrinterState.UNKNOWN_PRINT,
                    "ไม่ทราบผลพิมพ์ กรุณาตรวจกระดาษก่อนสั่งพิมพ์ซ้ำ")
            }
        } } catch (error: KioskPrinterException) {
            if (started && error.state != KioskPrinterState.UNKNOWN_PRINT)
                throw KioskPrinterException(KioskPrinterState.UNKNOWN_PRINT,
                    "ไม่ทราบผลพิมพ์ กรุณาตรวจกระดาษก่อนสั่งพิมพ์ซ้ำ")
            throw error
        }
    }

    private fun testPage(config: KioskPrinterConfig): ByteArray {
        val width = config.dots
        val bitmap = Bitmap.createBitmap(width, 450, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        canvas.drawColor(Color.WHITE)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.BLACK; textAlign = Paint.Align.CENTER }
        paint.typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
        paint.textSize = 32f
        canvas.drawText("BMS KIOSK", width / 2f, 48f, paint)
        paint.textSize = 27f
        canvas.drawText("ใบทดสอบเครื่องพิมพ์", width / 2f, 92f, paint)
        paint.typeface = Typeface.DEFAULT
        paint.textSize = 21f
        canvas.drawText("ไม่ใช่ใบเสร็จรับเงิน", width / 2f, 127f, paint)
        canvas.drawText("คิวทดสอบ A042 · ${config.paperWidth} มม.", width / 2f, 162f, paint)
        val matrix = MultiFormatWriter().encode("BMS-PRINTER-TEST", BarcodeFormat.QR_CODE, 210, 210,
            mapOf(EncodeHintType.MARGIN to 2, EncodeHintType.ERROR_CORRECTION to ErrorCorrectionLevel.M))
        val left = (width - matrix.width) / 2
        for (y in 0 until matrix.height) for (x in 0 until matrix.width)
            if (matrix[x, y]) bitmap.setPixel(left + x, 190 + y, Color.BLACK)
        canvas.drawText("BMS-PRINTER-TEST", width / 2f, 430f, paint)
        return raster(bitmap).also { bitmap.recycle() }
    }

    /** GS v 0 raster in short bands for small ESC/POS buffers. */
    private fun raster(bitmap: Bitmap): ByteArray {
        val output = ByteArrayOutputStream()
        output.write(byteArrayOf(0x1b, 0x40))
        val widthBytes = (bitmap.width + 7) / 8
        for (top in 0 until bitmap.height step 96) {
            val rows = minOf(96, bitmap.height - top)
            output.write(byteArrayOf(0x1d, 0x76, 0x30, 0x00,
                (widthBytes and 0xff).toByte(), (widthBytes shr 8).toByte(),
                (rows and 0xff).toByte(), (rows shr 8).toByte()))
            for (y in top until top + rows) for (byteIndex in 0 until widthBytes) {
                var bits = 0
                for (bit in 0..7) {
                    val x = byteIndex * 8 + bit
                    if (x < bitmap.width && Color.red(bitmap.getPixel(x, y)) < 128) bits = bits or (0x80 shr bit)
                }
                output.write(bits)
            }
        }
        output.write(byteArrayOf(0x1b, 0x64, 0x03)) // Feed only. No cutter or cash drawer command.
        return output.toByteArray()
    }
}
