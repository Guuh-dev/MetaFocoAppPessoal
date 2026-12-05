package app.metafoco.android

import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest

@CapacitorPlugin(name = "MetaOta")
class MetaOtaPlugin : Plugin() {

    private fun otaDir(): File = File(context.filesDir, "ota")
    private fun prefs() = context.getSharedPreferences("meta_ota_prefs", android.content.Context.MODE_PRIVATE)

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
        if (!backup.exists()) {
            call.reject("Não existe versão OTA anterior para rollback.")
            return
        }
        active.deleteRecursively()
        backup.renameTo(active)
        prefs().edit().putInt("pendingBoots", 0).putString("activeBundleId", "previous").apply()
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
            val manifest = JSONObject(raw)
            val downloadUrl = manifest.optString("downloadUrl")
            val sha256 = manifest.optString("sha256")
            val bundleId = manifest.optString("bundleId")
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
                    val zip = File(dir, "$bundleId.zip")
                    openHttpsWithRedirects(
                        initialUrl = downloadUrl,
                        authToken = authToken,
                        allowedAuthHost = initialHost,
                    ).use { input ->
                        zip.outputStream().use { output -> input.copyTo(output) }
                    }

                    val actual = MessageDigest.getInstance("SHA-256").digest(zip.readBytes()).joinToString("") { "%02x".format(it) }
                    if (!actual.equals(sha256, ignoreCase = true)) {
                        zip.delete()
                        call.reject("Integridade OTA inválida: SHA-256 não confere.")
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
                    backup.deleteRecursively()
                    if (active.exists()) active.renameTo(backup)
                    staging.renameTo(active)
                    zip.delete()

                    prefs().edit()
                        .putInt("pendingBoots", 0)
                        .putBoolean("confirmed", false)
                        .putString("activeBundleId", bundleId)
                        .apply()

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
