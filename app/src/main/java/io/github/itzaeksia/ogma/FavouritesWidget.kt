package io.github.itzaeksia.ogma

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.widget.RemoteViews
import org.json.JSONObject

/** Home screen widget listing favourite files. */
class FavouritesWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        for (id in ids) draw(context, manager, id)
    }

    override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) = draw(context, manager, id)

    companion object {
        fun refresh(context: Context) {
            val manager = AppWidgetManager.getInstance(context) ?: return
            for (id in manager.getAppWidgetIds(ComponentName(context, FavouritesWidget::class.java))) draw(context, manager, id)
        }

        private fun open(context: Context, code: String, change: Intent.() -> Unit): PendingIntent {
            // A different address each time stops Android merging the buttons together.
            val intent = Intent(context, MainActivity::class.java).setAction(MainActivity.OPEN).setData(Uri.fromParts("ogma", code, null))
            intent.change()
            return PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        }

        private fun draw(context: Context, manager: AppWidgetManager, id: Int) {
            val views = RemoteViews(context.packageName, R.layout.widget)
            views.setOnClickPendingIntent(R.id.widget_title, open(context, "home") {})
            views.setOnClickPendingIntent(R.id.widget_paste, open(context, "paste") { putExtra(MainActivity.EXTRA_DO, "paste") })
            views.setOnClickPendingIntent(R.id.widget_open, open(context, "open") { putExtra(MainActivity.EXTRA_DO, "open") })
            views.removeAllViews(R.id.widget_list)
            val height = manager.getAppWidgetOptions(id).getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 180)
            val room = ((height - 60) / 44).coerceIn(1, 12)
            val favourites = try {
                Store(context).get("library")?.let { JSONObject(it).optJSONArray("favs") }
            } catch (e: Exception) {
                null
            }
            val count = minOf(favourites?.length() ?: 0, room)
            for (i in 0 until count) {
                val f = favourites!!.getJSONObject(i)
                val row = RemoteViews(context.packageName, R.layout.widget_row)
                row.setTextViewText(R.id.widget_row_name, f.optString("name").replace(Regex("\\.(md|markdown)$", RegexOption.IGNORE_CASE), ""))
                row.setOnClickPendingIntent(R.id.widget_row_name, open(context, f.optString("uri")) { putExtra(MainActivity.EXTRA_DOC, f.optString("uri")) })
                views.addView(R.id.widget_list, row)
            }
            views.setViewVisibility(R.id.widget_empty, if (count == 0) View.VISIBLE else View.GONE)
            manager.updateAppWidget(id, views)
        }
    }
}
