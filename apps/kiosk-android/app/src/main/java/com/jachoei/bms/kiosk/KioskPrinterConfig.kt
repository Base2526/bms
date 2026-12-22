package com.jachoei.bms.kiosk

import android.content.Context
import android.util.AtomicFile
import org.json.JSONObject
import java.io.File

/** A printer address is a device preference, never a payment or receipt credential. */
data class KioskPrinterConfig(val host: String, val port: Int, val paperWidth: Int) {
    val dots: Int get() = if (paperWidth == 58) 384 else 576

    companion object {
        fun parse(hostInput: String, portInput: String, widthInput: Int): KioskPrinterConfig? {
            val host = hostInput.trim()
            val pieces = host.split('.')
            if (pieces.size != 4 || pieces.any { !Regex("^(0|[1-9][0-9]{0,2})$").matches(it) }) return null
            val octets = pieces.map { it.toIntOrNull() ?: return null }
            if (octets.any { it > 255 }) return null
            val local = octets[0] == 10 ||
                (octets[0] == 172 && octets[1] in 16..31) ||
                (octets[0] == 192 && octets[1] == 168) ||
                (octets[0] == 169 && octets[1] == 254)
            val port = portInput.toIntOrNull() ?: return null
            if (!local || port !in 1024..65535 || widthInput !in setOf(58, 80)) return null
            return KioskPrinterConfig(host, port, widthInput)
        }
    }
}

/** Separate from the Keystore protected kiosk credential so a printer fault cannot erase pairing. */
class KioskPrinterConfigStore(context: Context) {
    private val file = AtomicFile(File(context.noBackupFilesDir, "kiosk-printer.json"))

    fun read(): KioskPrinterConfig? = try {
        val data = file.openRead().use { input ->
            val bytes = input.readBytes()
            if (bytes.size > 1024) return null
            JSONObject(String(bytes, Charsets.UTF_8))
        }
        KioskPrinterConfig.parse(data.getString("host"), data.getInt("port").toString(),
            data.getInt("paperWidth"))
    } catch (_: Exception) { null }

    fun write(config: KioskPrinterConfig) {
        require(KioskPrinterConfig.parse(config.host, config.port.toString(), config.paperWidth) == config)
        val bytes = JSONObject().put("host", config.host).put("port", config.port)
            .put("paperWidth", config.paperWidth).toString().toByteArray(Charsets.UTF_8)
        val stream = file.startWrite()
        try { stream.write(bytes); file.finishWrite(stream) }
        catch (error: Exception) { file.failWrite(stream); throw error }
    }

    fun clear() { file.delete() }
}
