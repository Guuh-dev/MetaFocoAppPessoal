package app.metafoco.android

import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest

object OtaSemver {
    fun compare(a: String, b: String): Int? {
        val ra = Regex("^(\\d+)\\.(\\d+)\\.(\\d+)").matchEntire(a.trim())?.destructured
        val rb = Regex("^(\\d+)\\.(\\d+)\\.(\\d+)").matchEntire(b.trim())?.destructured
        if (ra == null || rb == null) return null
        val av = listOf(ra.component1().toInt(), ra.component2().toInt(), ra.component3().toInt())
        val bv = listOf(rb.component1().toInt(), rb.component2().toInt(), rb.component3().toInt())
        for (i in 0..2) {
            if (av[i] != bv[i]) return av[i].compareTo(bv[i])
        }
        return 0
    }
}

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
    fun notifyAppReady(call: PluginCall) {
        prefs().edit().putInt("pendingBoots", 0).putBoolean("confirmed", true).apply()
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
        bridge.setServerBasePath("${active.absolutePath}/")
        call.resolve(com.getcapacitor.JSObject("{\"rolledBack\":true}"))
    }

    @PluginMethod
    fun downloadAndApply(call: PluginCall) {
        val raw = call.getString("manifest")
        if (raw.isNullOrBlank()) {
            call.reject("Manifesto OTA ausente.")
            return
        }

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

            Thread {
                try {
                    val dir = otaDir()
                    dir.mkdirs()
                    val zip = File(dir, "$bundleId.zip")
                    java.net.URL(downloadUrl).openStream().use { input -> zip.outputStream().use { output -> input.copyTo(output) } }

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

                    bridge.setServerBasePath("${active.absolutePath}/")
                    call.resolve(com.getcapacitor.JSObject("{\"applied\":true,\"bundleId\":\"$bundleId\"}"))
                } catch (error: Exception) {
                    call.reject("Falha ao aplicar OTA: ${error.message ?: "erro desconhecido"}")
                }
            }.start()
        } catch (error: Exception) {
            call.reject("Manifesto OTA inválido: ${error.message ?: "erro desconhecido"}")
        }
    }

    private fun unzipSafely(zipFile: File, destination: File) {
        val canonicalDestination = destination.canonicalFile
        java.util.zip.ZipInputStream(zipFile.inputStream()).use { input ->
            while (true) {
                val entry = input.nextEntry ?: break
                val target = File(destination, entry.name)
                val canonicalTarget = target.canonicalFile
                if (!canonicalTarget.path.startsWith(canonicalDestination.path + File.separator)) {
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
