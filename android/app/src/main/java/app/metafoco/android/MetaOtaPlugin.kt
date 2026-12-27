package app.metafoco.android

import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest
import java.io.FileOutputStream

@CapacitorPlugin(name = "MetaOta")
class MetaOtaPlugin : Plugin() {

    private fun otaDir(): File = File(context.filesDir, "ota")
    private fun prefs() = context.getSharedPreferences("meta_ota_prefs", android.content.Context.MODE_PRIVATE)

    private fun nativeVersion(): String = try {
        context.packageManager.getPackageInfo(context.packageName, 0).versionName ?: "2.0.0"
    } catch (_: Exception) { "2.0.0" }

    private fun writeTransaction(dir: File, value: JSONObject) {
        val temp = File(dir, "transaction.tmp")
        val journal = File(dir, "transaction.json")
        FileOutputStream(temp).use { stream ->
            stream.write(value.toString().toByteArray(Charsets.UTF_8))
            stream.fd.sync()
        }
        if (!temp.renameTo(journal)) throw java.io.IOException("Não foi possível registrar transação OTA.")
    }

    @PluginMethod
    fun getStatus(call: PluginCall) {
        val result = JSONObject()
        result.put("activeBundleId", prefs().getString("activeBundleId", "native") ?: "native")
        result.put("serverBasePath", prefs().getString("serverBasePath", null))
        call.resolve(com.getcapacitor.JSObject(result.toString()))
    }

    @PluginMethod
    fun getCurrentBundle(call: PluginCall) {
        val active = prefs().getString("activeBundleId", null)
        val bundleId = if (active.isNullOrBlank() || active == "native") null else active
        val nativeVersion = try {
            context.packageManager.getPackageInfo(context.packageName, 0).versionName ?: "1.0.0"
        } catch (_: Exception) {
            "1.0.0"
        }
        val result = com.getcapacitor.JSObject()
        result.put("bundleId", bundleId)
        result.put("nativeVersion", nativeVersion)
        call.resolve(result)
    }

    @PluginMethod
    fun fetchManifest(call: PluginCall) {
        val rawUrl = call.getString("url")?.trim() ?: ""
        if (!rawUrl.startsWith("https://")) {
            call.reject("A URL do manifesto OTA deve usar HTTPS.")
            return
        }

        Thread {
            try {
                val body = openHttpsWithRedirects(rawUrl).use { stream ->
                    stream.bufferedReader(Charsets.UTF_8).readText()
                }
                val envelope = JSONObject(body).optJSONObject("signing")
                    ?: throw SecurityException("Manifesto OTA sem envelope assinado.")
                OtaManifestVerifier.verify(envelope, nativeVersion())
                val result = com.getcapacitor.JSObject()
                result.put("body", body)
                call.resolve(result)
            } catch (error: Exception) {
                call.reject("Falha ao consultar manifesto OTA: ${error.message ?: "erro desconhecido"}")
            }
        }.start()
    }

    @PluginMethod
    fun notifyAppReady(call: PluginCall) {
        OtaBootGuard.notifyAppReady(context)
        call.resolve()
    }

    @PluginMethod
    fun rollback(call: PluginCall) {
        val dir = otaDir()
        val active = File(dir, "active")
        val backup = File(dir, "backup")
        val journal = File(dir, "transaction.json")
        if (journal.exists()) {
            call.reject("Há uma transação OTA anterior que precisa de recuperação.")
            return
        }
        if (!backup.exists()) {
            call.reject("Não existe versão OTA anterior para rollback.")
            return
        }
        val failed = File(dir, "failed")
        try {
            writeTransaction(dir, JSONObject().put("type", "rollback")
                .put("targetBundleId", prefs().getString("previousBundleId", "native"))
                .put("previousActiveBundleId", prefs().getString("activeBundleId", "native"))
                .put("sequence", prefs().getLong("highestSequence", 0)))
        } catch (error: Exception) {
            call.reject("Não foi possível preparar o rollback seguro: ${error.message}")
            return
        }
        failed.deleteRecursively()
        if (active.exists() && !active.renameTo(failed)) {
            journal.delete()
            call.reject("Não foi possível preservar o bundle ativo para rollback.")
            return
        }
        if (!backup.renameTo(active)) {
            if (failed.exists()) failed.renameTo(active)
            journal.delete()
            call.reject("Não foi possível restaurar o bundle OTA anterior.")
            return
        }
        val state = prefs()
        val priorBundle = state.getString("previousBundleId", "native") ?: "native"
        val priorVersion = state.getString("previousWebVersion", null)
        val committed = state.edit().putInt("pendingBoots", 0).putBoolean("confirmed", true)
            .putString("activeBundleId", priorBundle).putString("activeWebVersion", priorVersion)
            .remove("previousBundleId").remove("previousWebVersion").commit()
        if (!committed) {
            if (active.exists() && !active.renameTo(backup)) {
                call.reject("Rollback não registrado; o bundle de rollback permanece ativo para recuperação.")
                return
            }
            if (failed.exists()) failed.renameTo(active)
            journal.delete()
            call.reject("Não foi possível registrar o rollback; bundle ativo restaurado.")
            return
        }
        failed.deleteRecursively()
        journal.delete()
        activity?.runOnUiThread {
            bridge.setServerBasePath("${active.absolutePath}/")
        }
        call.resolve(com.getcapacitor.JSObject("{\"rolledBack\":true}"))
    }

    @PluginMethod
    fun downloadAndApply(call: PluginCall) {
        val raw = call.getString("manifest")
        if (raw.isNullOrBlank()) {
            call.reject("Manifesto OTA ausente.")
            return
        }
        val authToken = call.getString("authToken")?.trim()?.takeIf { it.isNotEmpty() }

        try {
            val envelope = JSONObject(raw).optJSONObject("signing")
                ?: throw SecurityException("Manifesto OTA sem envelope assinado.")
            val manifest = OtaManifestVerifier.verify(envelope, nativeVersion())
            val downloadUrl = manifest.optString("downloadUrl")
            val sha256 = manifest.optString("sha256")
            val bundleId = manifest.optString("bundleId")
            val sequence = manifest.optLong("sequence")
            val rollbackOf = manifest.optString("rollbackOf").takeIf { it.isNotBlank() && it != "null" }
            val state = prefs()
            val highestSequence = state.getLong("highestSequence", 0)
            val activeBundleId = state.getString("activeBundleId", "native") ?: "native"
            val previousBundleId = state.getString("previousBundleId", null)
            val activeWebVersion = state.getString("activeWebVersion", null)
            when (OtaInstallPolicy.evaluate(
                sequence, highestSequence, activeBundleId, previousBundleId, bundleId, rollbackOf,
                activeWebVersion, manifest.optString("appVersion"),
            )) {
                OtaInstallDecision.REPLAY_OR_OLD_SEQUENCE -> {
                    call.reject("Manifesto OTA repetido ou com sequência antiga.")
                    return
                }
                OtaInstallDecision.UNAUTHORIZED_ROLLBACK -> {
                    call.reject("Rollback OTA não autorizado para o bundle ativo.")
                    return
                }
                OtaInstallDecision.DOWNGRADE -> {
                    call.reject("Downgrade OTA bloqueado.")
                    return
                }
                OtaInstallDecision.ALLOW -> Unit
            }
            if (!downloadUrl.startsWith("https://")) {
                call.reject("O download OTA deve usar HTTPS.")
                return
            }
            if (!Regex("^[a-zA-Z0-9._-]+$").matches(bundleId)) {
                call.reject("BundleId OTA inválido.")
                return
            }
            val initialHost = try {
                java.net.URL(downloadUrl).host
            } catch (_: Exception) {
                ""
            }

            Thread {
                try {
                    val dir = otaDir()
                    dir.mkdirs()
                    val zip = File(dir, ".$bundleId.download")
                    zip.delete()
                    openHttpsWithRedirects(
                        initialUrl = downloadUrl,
                        authToken = authToken,
                        allowedAuthHost = initialHost,
                    ).use { input ->
                        zip.outputStream().use { output ->
                            val buffer = ByteArray(64 * 1024)
                            var received = 0L
                            while (true) {
                                val count = input.read(buffer)
                                if (count < 0) break
                                received += count
                                if (received > manifest.optLong("sizeBytes") || received > 25L * 1024 * 1024) {
                                    throw SecurityException("Download OTA excedeu o tamanho assinado.")
                                }
                                output.write(buffer, 0, count)
                            }
                        }
                    }

                    val actual = MessageDigest.getInstance("SHA-256").digest(zip.readBytes()).joinToString("") { "%02x".format(it) }
                    if (!actual.equals(sha256, ignoreCase = true)) {
                        zip.delete()
                        call.reject("Integridade OTA inválida: SHA-256 não confere.")
                        return@Thread
                    }
                    if (zip.length() != manifest.optLong("sizeBytes")) {
                        zip.delete()
                        call.reject("Tamanho do bundle OTA divergente do manifesto assinado.")
                        return@Thread
                    }

                    val staging = File(dir, "staging-$bundleId")
                    staging.deleteRecursively()
                    staging.mkdirs()
                    unzipSafely(zip, staging)
                    if (!File(staging, "index.html").exists()) {
                        staging.deleteRecursively()
                        call.reject("Pacote OTA inválido: index.html ausente.")
                        return@Thread
                    }

                    val active = File(dir, "active")
                    val backup = File(dir, "backup")
                    val journal = File(dir, "transaction.json")
                    if (journal.exists()) throw SecurityException("Há uma transação OTA anterior que precisa de recuperação.")
                    val hadActive = active.exists()
                    backup.deleteRecursively()
                    writeTransaction(dir, JSONObject().put("type", "install")
                        .put("targetBundleId", bundleId).put("sequence", sequence).put("hadActive", hadActive)
                        .put("previousBundleId", activeBundleId)
                        .put("previousWebVersion", state.getString("activeWebVersion", null)))
                    if (hadActive && !active.renameTo(backup)) throw java.io.IOException("Não foi possível preservar o bundle OTA funcional.")
                    if (!staging.renameTo(active)) {
                        if (hadActive && backup.exists()) backup.renameTo(active)
                        journal.delete()
                        throw java.io.IOException("Não foi possível ativar o novo bundle; o bundle anterior foi preservado.")
                    }
                    zip.delete()

                    if (!prefs().edit()
                        .putInt("pendingBoots", 0)
                        .putBoolean("confirmed", false)
                        .putString("activeBundleId", bundleId)
                        .putString("previousBundleId", if (hadActive) activeBundleId else null)
                        .putString("previousWebVersion", state.getString("activeWebVersion", null))
                        .putString("activeWebVersion", manifest.optString("appVersion"))
                        .putLong("highestSequence", sequence)
                        .commit()) {
                        active.deleteRecursively()
                        if (backup.exists()) backup.renameTo(active)
                        journal.delete()
                        throw java.io.IOException("Não foi possível registrar estado OTA; bundle anterior restaurado.")
                    }
                    journal.delete()

                    activity?.runOnUiThread {
                        bridge.setServerBasePath("${active.absolutePath}/")
                    }
                    call.resolve(com.getcapacitor.JSObject("{\"applied\":true,\"bundleId\":\"$bundleId\"}"))
                } catch (error: Exception) {
                    call.reject("Falha ao aplicar OTA: ${error.message ?: "erro desconhecido"}")
                }
            }.start()
        } catch (error: Exception) {
            call.reject("Manifesto OTA inválido: ${error.message ?: "erro desconhecido"}")
        }
    }

    private fun openHttpsWithRedirects(
        initialUrl: String,
        maxHops: Int = 5,
        authToken: String? = null,
        allowedAuthHost: String? = null,
    ): java.io.InputStream {
        var currentUrl = initialUrl
        for (hop in 0 until maxHops) {
            if (!currentUrl.startsWith("https://")) {
                throw SecurityException("Redirecionamento OTA inseguro (exige HTTPS).")
            }
            val parsedUrl = java.net.URL(currentUrl)
            val conn = (parsedUrl.openConnection() as java.net.HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = 15_000
                readTimeout = 30_000
                setRequestProperty("User-Agent", "META-Android-OTA/1.0")
                if (
                    !authToken.isNullOrEmpty() &&
                    !allowedAuthHost.isNullOrBlank() &&
                    parsedUrl.protocol.equals("https", ignoreCase = true) &&
                    parsedUrl.host.equals(allowedAuthHost, ignoreCase = true)
                ) {
                    setRequestProperty("Authorization", "Bearer $authToken")
                    setRequestProperty("X-META-API-Key", authToken)
                }
            }
            val code = conn.responseCode
            if (code in 300..399) {
                val location = conn.getHeaderField("Location")?.trim()
                conn.disconnect()
                if (location.isNullOrBlank()) {
                    throw java.io.IOException("Redirecionamento OTA sem destino ($code).")
                }
                currentUrl = java.net.URL(parsedUrl, location).toString()
                continue
            }
            if (code !in 200..299) {
                conn.disconnect()
                throw java.io.IOException("Servidor OTA respondeu HTTP $code.")
            }
            return conn.inputStream
        }
        throw java.io.IOException("Muitos redirecionamentos ao baixar OTA.")
    }

    private fun unzipSafely(zipFile: File, destination: File) {
        val canonicalDestinationPath = destination.canonicalPath
        java.util.zip.ZipInputStream(zipFile.inputStream()).use { input ->
            while (true) {
                val entry = input.nextEntry ?: break
                val target = File(destination, entry.name)
                val canonicalTargetPath = target.canonicalPath
                if (!canonicalTargetPath.startsWith(canonicalDestinationPath + File.separator)) {
                    throw SecurityException("Entrada ZIP fora do diretório OTA.")
                }
                if (entry.isDirectory) {
                    target.mkdirs()
                } else {
                    target.parentFile?.mkdirs()
                    target.outputStream().use { output -> input.copyTo(output) }
                }
                input.closeEntry()
            }
        }
    }
}
