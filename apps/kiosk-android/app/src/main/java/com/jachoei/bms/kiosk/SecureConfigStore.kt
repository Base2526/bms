package com.jachoei.bms.kiosk

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileNotFoundException
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

data class KioskConfig(val url: String, val credential: String, val pinVersion: String)
class KioskConfigError : Exception("Secure kiosk configuration is unavailable")

class SecureConfigStore(context: Context, private val allowedOrigins: Set<String> = KioskUrlPolicy.cloudOrigins) {
    private val file = AtomicFile(File(context.noBackupFilesDir, "kiosk-config.aesgcm"))
    private val alias = "bms-kiosk-device-v1"

    private fun key(create: Boolean): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        val existing = store.getKey(alias, null) as? SecretKey
        if (existing != null) return existing
        if (!create) throw KioskConfigError()
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(KeyGenParameterSpec.Builder(alias,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setRandomizedEncryptionRequired(true)
            .build())
        return generator.generateKey()
    }

    fun read(): KioskConfig? {
        val input = try { file.openRead() }
        catch (_: FileNotFoundException) {
            if (file.baseFile.exists()) throw KioskConfigError()
            return null
        } catch (_: Exception) { throw KioskConfigError() }
        try {
            val bytes = input.use { stream ->
                val output = ByteArrayOutputStream()
                val buffer = ByteArray(1024)
                while (true) {
                    val count = stream.read(buffer)
                    if (count < 0) break
                    if (output.size() + count > 8192) throw KioskConfigError()
                    output.write(buffer, 0, count)
                }
                output.toByteArray()
            }
            if (bytes.size !in 30..8192 || bytes[0].toInt() != 1) throw KioskConfigError()
            val iv = bytes.copyOfRange(1, 13)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key(false), GCMParameterSpec(128, iv))
            val data = JSONObject(String(cipher.doFinal(bytes.copyOfRange(13, bytes.size)), Charsets.UTF_8))
            val config = KioskConfig(data.getString("url"), data.getString("credential"), data.getString("pinVersion"))
            if (KioskUrlPolicy.parse(config.url, allowedOrigins) == null || !KioskUrlPolicy.validCredential(config.credential) ||
                !Regex("[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}").matches(config.pinVersion))
                throw KioskConfigError()
            return config
        } catch (_: Exception) { throw KioskConfigError() }
    }

    fun write(config: KioskConfig) {
        if (KioskUrlPolicy.parse(config.url, allowedOrigins) == null || !KioskUrlPolicy.validCredential(config.credential) ||
            !Regex("[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}").matches(config.pinVersion))
            throw KioskConfigError()
        try {
            val plain = JSONObject().put("url", config.url).put("credential", config.credential)
                .put("pinVersion", config.pinVersion).toString().toByteArray(Charsets.UTF_8)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, key(true))
            val output = byteArrayOf(1) + cipher.iv + cipher.doFinal(plain)
            val stream = file.startWrite()
            try { stream.write(output); file.finishWrite(stream) }
            catch (error: Exception) { file.failWrite(stream); throw error }
        } catch (_: Exception) { throw KioskConfigError() }
    }
}
