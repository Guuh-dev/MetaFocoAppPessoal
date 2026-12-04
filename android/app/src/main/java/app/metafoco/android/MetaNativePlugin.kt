package app.metafoco.android

import android.content.Intent
import androidx.core.content.FileProvider
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File

@CapacitorPlugin(name = "MetaNative")
class MetaNativePlugin : Plugin() {

    @PluginMethod
    fun syncWidgetSnapshot(call: PluginCall) {
        val payload = call.getString("payloadJson")
        if (payload.isNullOrBlank() || payload.length > MAX_PAYLOAD) {
            call.reject("payloadJson inválido")
            return
        }
        try {
            org.json.JSONObject(payload)
        } catch (e: Exception) {
            call.reject("payloadJson não é JSON válido")
            return
        }
        context.getSharedPreferences(MetaWidgetProvider.PREFS, android.content.Context.MODE_PRIVATE)
            .edit().putString(MetaWidgetProvider.KEY_SNAPSHOT, payload).apply()
        MetaWidgetProvider.requestUpdate(context)
        call.resolve()
    }

    @PluginMethod
    fun shareTextFile(call: PluginCall) {
        val content = call.getString("content")
        if (content == null) {
            call.reject("content obrigatório")
            return
        }
        val filename = sanitizeFilename(call.getString("filename") ?: "meta-export.txt")
        val mime = call.getString("mimeType") ?: "text/plain"
        try {
            val dir = File(context.cacheDir, "exports").apply { mkdirs() }
            val file = File(dir, filename)
            file.writeText(content, Charsets.UTF_8)
            val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
            val send = Intent(Intent.ACTION_SEND).apply {
                type = mime
                putExtra(Intent.EXTRA_STREAM, uri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            val chooser = Intent.createChooser(send, call.getString("title") ?: "Compartilhar").apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(chooser)
            call.resolve(JSObject().put("shared", true))
        } catch (e: Exception) {
            call.reject("Falha ao compartilhar: ${e.message}")
        }
    }

    companion object {
        private const val MAX_PAYLOAD = 64 * 1024

        fun sanitizeFilename(raw: String): String {
            val base = raw.substringAfterLast('/').substringAfterLast('\\')
            val clean = base.replace(Regex("[^A-Za-z0-9._-]"), "_").trimStart('.')
            return clean.take(80).ifEmpty { "meta-export.txt" }
        }
    }
}
