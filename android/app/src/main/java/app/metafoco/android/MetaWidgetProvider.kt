package app.metafoco.android

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.view.View
import android.widget.RemoteViews
import org.json.JSONObject

class MetaWidgetProvider : AppWidgetProvider() {

    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        ids.forEach { manager.updateAppWidget(it, buildViews(context)) }
    }

    companion object {
        const val PREFS = "meta_widget_prefs"
        const val KEY_SNAPSHOT = "snapshot"

        fun requestUpdate(context: Context) {
            val manager = AppWidgetManager.getInstance(context)
            val ids = manager.getAppWidgetIds(ComponentName(context, MetaWidgetProvider::class.java))
            ids.forEach { manager.updateAppWidget(it, buildViews(context)) }
        }

        fun parseColor(value: String?, fallback: Int): Int =
            try { Color.parseColor(value) } catch (e: Exception) { fallback }

        private fun link(context: Context, uri: String, code: Int): PendingIntent {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(uri)).setPackage(context.packageName)
            return PendingIntent.getActivity(
                context, code, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
        }

        private val rows = intArrayOf(R.id.widget_mission_1, R.id.widget_mission_2, R.id.widget_mission_3)

        fun buildViews(context: Context): RemoteViews {
            val views = RemoteViews(context.packageName, R.layout.widget_meta_home)
            val json = try {
                context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_SNAPSHOT, null)
                    ?.let { JSONObject(it) }
            } catch (e: Exception) { null }

            views.setOnClickPendingIntent(R.id.widget_root, link(context, "metafoco://home", 1))
            views.setOnClickPendingIntent(R.id.widget_focus_button, link(context, "metafoco://focus", 2))

            if (json == null) {
                views.setTextViewText(R.id.widget_title, "META")
                views.setTextViewText(R.id.widget_progress_text, "Abra o app para sincronizar")
                views.setProgressBar(R.id.widget_progress, 100, 0, false)
                rows.forEach { views.setViewVisibility(it, View.GONE) }
                return views
            }

            val text = parseColor(json.optString("textColor"), Color.WHITE)
            val muted = parseColor(json.optString("mutedTextColor"), Color.GRAY)
            val accent = parseColor(json.optString("accentColor"), Color.GREEN)
            val dark = json.optString("theme") != "light"
            views.setInt(R.id.widget_root, "setBackgroundResource",
                if (dark) R.drawable.widget_bg_dark else R.drawable.widget_bg_light)

            val percent = json.optInt("weeklyPercent", 0).coerceIn(0, 100)
            views.setTextViewText(R.id.widget_title, "META · ${json.optString("rank")} Nv ${json.optInt("level", 1)}")
            views.setTextColor(R.id.widget_title, text)
            views.setTextViewText(
                R.id.widget_progress_text,
                "Semana $percent% · ${json.optInt("completedMissions")}/${json.optInt("totalMissions")}" +
                    (json.optInt("overdueCount").takeIf { it > 0 }?.let { " · $it atrasada(s)" } ?: ""),
            )
            views.setTextColor(R.id.widget_progress_text, muted)
            views.setProgressBar(R.id.widget_progress, 100, percent, false)
            views.setTextColor(R.id.widget_focus_button, accent)
            views.setTextViewText(
                R.id.widget_focus_button,
                if (json.optBoolean("focusActive")) "Foco ativo" else "Iniciar foco",
            )

            val missions = json.optJSONArray("upcomingMissions")
            rows.forEachIndexed { i, rowId ->
                val m = missions?.optJSONObject(i)
                if (m == null) {
                    views.setViewVisibility(rowId, View.GONE)
                } else {
                    val time = m.optString("time")
                    views.setViewVisibility(rowId, View.VISIBLE)
                    views.setTextViewText(rowId, (if (time.isNotEmpty()) "$time  " else "") + m.optString("title"))
                    views.setTextColor(rowId, if (m.optBoolean("overdue")) Color.parseColor("#F87171") else text)
                    views.setOnClickPendingIntent(
                        rowId, link(context, "metafoco://focus?missionId=" + Uri.encode(m.optString("id")), 10 + i),
                    )
                }
            }
            return views
        }
    }
}
