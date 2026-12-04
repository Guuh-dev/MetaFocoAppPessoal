package app.metafoco.android

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.widget.RemoteViews
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import org.json.JSONObject

@CapacitorPlugin(name = "MetaNative")
class MetaNativePlugin : Plugin() {

    @PluginMethod
    fun syncWidgetSnapshot(call: PluginCall) {
        val snapshot = call.getString("snapshot")
        if (snapshot.isNullOrBlank()) {
            call.reject("Snapshot do widget ausente.")
            return
        }

        val prefs = context.getSharedPreferences("meta_widget_prefs", Context.MODE_PRIVATE)
        prefs.edit().putString("widget_snapshot", snapshot).apply()

        val manager = AppWidgetManager.getInstance(context)
        val ids = manager.getAppWidgetIds(ComponentName(context, MetaWidgetProvider::class.java))
        if (ids.isNotEmpty()) {
            val intent = android.content.Intent(context, MetaWidgetProvider::class.java).apply {
                action = AppWidgetManager.ACTION_APPWIDGET_UPDATE
                putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids)
            }
            context.sendBroadcast(intent)
        }

        call.resolve()
    }

    @PluginMethod
    fun shareTextFile(call: PluginCall) {
        val filename = call.getString("filename")?.replace(Regex("[^a-zA-Z0-9._-]", RegexOption.IGNORE_CASE), "_")
            ?.take(120)?.ifBlank { "meta-export.txt" } ?: "meta-export.txt"
        val mimeType = call.getString("mimeType") ?: "text/plain"
        val content = call.getString("content") ?: ""
        val title = call.getString("title") ?: "Compartilhar META"

        val dir = java.io.File(context.cacheDir, "meta_exports")
        dir.mkdirs()
        val file = java.io.File(dir, filename)
        file.writeText(content, Charsets.UTF_8)

        val uri = androidx.core.content.FileProvider.getUriForFile(
            context,
            "${context.packageName}.fileprovider",
            file,
        )

        val intent = android.content.Intent(android.content.Intent.ACTION_SEND).apply {
            type = mimeType
            putExtra(android.content.Intent.EXTRA_STREAM, uri)
            putExtra(android.content.Intent.EXTRA_SUBJECT, title)
            putExtra(android.content.Intent.EXTRA_TEXT, title)
            addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }

        val chooser = android.content.Intent.createChooser(intent, title)
        chooser.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(chooser)
        call.resolve()
    }
}
