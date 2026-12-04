package app.metafoco.android

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.RemoteViews
import org.json.JSONObject

class MetaWidgetProvider : AppWidgetProvider() {

    companion object {
        fun requestUpdate(context: Context) {
            val intent = Intent(context, MetaWidgetProvider::class.java).apply {
                action = AppWidgetManager.ACTION_APPWIDGET_UPDATE
            }
            context.sendBroadcast(intent)
        }

        private fun pendingIntent(context: Context, uri: Uri): PendingIntent {
            val intent = Intent(Intent.ACTION_VIEW, uri).apply {
                setPackage(context.packageName)
                flags = Intent.FLAG_ACTIVITY_NEW_TASK
            }
            return PendingIntent.getActivity(
                context,
                uri.toString().hashCode(),
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
        }
    }

    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        appWidgetIds.forEach { id -> updateAppWidget(context, appWidgetManager, id) }
    }

    private fun updateAppWidget(context: Context, manager: AppWidgetManager, id: Int) {
        val views = RemoteViews(context.packageName, R.layout.widget_meta_home)
        val prefs = context.getSharedPreferences("meta_widget_prefs", Context.MODE_PRIVATE)
        val raw = prefs.getString("widget_snapshot", null)

        if (raw.isNullOrBlank()) {
            views.setTextViewText(R.id.widget_percent, "0%")
            views.setTextViewText(R.id.widget_missions, "Nenhuma missão carregada")
            views.setTextViewText(R.id.widget_overdue, "0 atrasadas")
        } else {
            try {
                val snapshot = JSONObject(raw)
                val percent = snapshot.optInt("weeklyPercent", 0)
                val overdue = snapshot.optInt("overdueCount", 0)
                val missions = snapshot.optJSONArray("upcomingMissions")
                views.setTextViewText(R.id.widget_percent, "$percent%")
                views.setTextViewText(R.id.widget_overdue, "$overdue atrasadas")

                val titles = mutableListOf<String>()
                if (missions != null) {
                    for (i in 0 until minOf(3, missions.length())) {
                        val mission = missions.optJSONObject(i) ?: continue
                        val title = mission.optString("title", "Missão META")
                        val overdueLabel = if (mission.optBoolean("overdue")) " • atrasada" else ""
                        titles.add("• $title$overdueLabel")
                    }
                }
                views.setTextViewText(
                    R.id.widget_missions,
                    if (titles.isEmpty()) "Nenhuma missão pendente" else titles.joinToString("\n"),
                )

                val background = snapshot.optString("backgroundColor", "#111312")
                val surface = snapshot.optString("surfaceColor", "#1B1F1D")
                val accent = snapshot.optString("accentColor", "#5EEAD4")
                val text = snapshot.optString("textColor", "#F5F3EE")
                val muted = snapshot.optString("mutedTextColor", "#A9B2AC")

                try {
                    views.setInt(R.id.widget_root, "setBackgroundColor", android.graphics.Color.parseColor(background))
                    views.setInt(R.id.widget_card, "setBackgroundColor", android.graphics.Color.parseColor(surface))
                    views.setTextColor(R.id.widget_percent, android.graphics.Color.parseColor(accent))
                    views.setTextColor(R.id.widget_missions, android.graphics.Color.parseColor(text))
                    views.setTextColor(R.id.widget_overdue, android.graphics.Color.parseColor(muted))
                } catch (_: IllegalArgumentException) {
                    // Mantém os recursos padrão do layout em caso de cor inválida.
                }
            } catch (_: Exception) {
                views.setTextViewText(R.id.widget_percent, "0%")
                views.setTextViewText(R.id.widget_missions, "Dados indisponíveis")
                views.setTextViewText(R.id.widget_overdue, "0 atrasadas")
            }
        }

        views.setOnClickPendingIntent(R.id.widget_root, pendingIntent(context, Uri.parse("metafoco://home")))
        views.setOnClickPendingIntent(R.id.widget_card, pendingIntent(context, Uri.parse("metafoco://focus")))
        manager.updateAppWidget(id, views)
    }
}
