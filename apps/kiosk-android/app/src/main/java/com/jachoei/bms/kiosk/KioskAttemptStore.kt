package com.jachoei.bms.kiosk

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import org.json.JSONObject
import java.io.File
import java.io.FileNotFoundException
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Keeps one uncertain guest submission across process death; never backs up or logs its payload. */
class KioskAttemptStore(context: Context) {
    data class Attempt(val url: String, val body: String, val key: String, val submissionId: String?)
    private val file = AtomicFile(File(context.noBackupFilesDir, "kiosk-attempt.aesgcm"))
    private val alias = "bms-kiosk-attempt-v1"

    private fun key(create: Boolean): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(alias, null) as? SecretKey)?.let { return it }
        if (!create) throw KioskConfigError()
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(KeyGenParameterSpec.Builder(alias,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setRandomizedEncryptionRequired(true).build())
        return generator.generateKey()
    }

    fun read(url: String): Attempt? {
        val raw = try { file.openRead().use { it.readBytes() } }
        catch (_: FileNotFoundException) { return null }
        catch (_: Exception) { throw KioskConfigError() }
        try {
            if (raw.size !in 30..65536 || raw[0].toInt() != 1) throw KioskConfigError()
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key(false), GCMParameterSpec(128, raw.copyOfRange(1, 13)))
            val json = JSONObject(String(cipher.doFinal(raw.copyOfRange(13, raw.size)), Charsets.UTF_8))
            if (json.getString("url") != url) return null
            val body = json.getString("body")
            val request = JSONObject(body)
            if (request.optString("action") != "submit" || request.optString("idempotencyKey") != json.getString("key"))
                throw KioskConfigError()
            return Attempt(url, body, json.getString("key"), json.optString("submissionId").ifBlank { null })
        } catch (_: Exception) { throw KioskConfigError() }
    }

    fun write(attempt: Attempt) {
        try {
            val plain = JSONObject().put("url", attempt.url).put("body", attempt.body)
                .put("key", attempt.key).put("submissionId", attempt.submissionId ?: "")
                .toString().toByteArray(Charsets.UTF_8)
            if (plain.size > 32768) throw KioskConfigError()
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, key(true))
            val bytes = byteArrayOf(1) + cipher.iv + cipher.doFinal(plain)
            val out = file.startWrite()
            try { out.write(bytes); file.finishWrite(out) }
            catch (error: Exception) { file.failWrite(out); throw error }
        } catch (_: Exception) { throw KioskConfigError() }
    }

    fun clear() { file.delete() }
}
