package com.ddji.app

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.widget.RemoteViews

class TodayWidgetProvider : AppWidgetProvider() {

    companion object {
        const val ACTION_TOGGLE_TASK = "com.ddji.app.WIDGET_TOGGLE_TASK"
        const val ACTION_REFRESH = "com.ddji.app.WIDGET_REFRESH"
        const val EXTRA_TASK_ID = "task_id"

        fun refreshAllWidgets(context: Context) {
            val app = context.applicationContext
            val manager = AppWidgetManager.getInstance(app)
            val ids = manager.getAppWidgetIds(ComponentName(app, TodayWidgetProvider::class.java))
            if (ids.isNotEmpty()) updateWidgets(app, manager, ids)
        }

        private fun updateWidgets(context: Context, manager: AppWidgetManager, ids: IntArray) {
            ids.forEach { updateAppWidget(context, manager, it) }
            manager.notifyAppWidgetViewDataChanged(ids, R.id.widget_task_list)
        }

        private fun broadcastIntent(context: Context, reqCode: Int, action: String, flags: Int): PendingIntent =
            PendingIntent.getBroadcast(
                context, reqCode,
                Intent(context, TodayWidgetProvider::class.java).apply { this.action = action },
                flags,
            )

        fun updateAppWidget(context: Context, appWidgetManager: AppWidgetManager, appWidgetId: Int) {
            val pendingCount = ReminderStore.getWidgetTasks(context).count { !it.completed }
            val serviceIntent = Intent(context, TodayWidgetRemoteViewsService::class.java).apply {
                putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId)
                data = Uri.parse(toUri(Intent.URI_INTENT_SCHEME))
            }
            val toggleFlags = PendingIntent.FLAG_UPDATE_CURRENT or
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0

            val views = RemoteViews(context.packageName, R.layout.widget_today).apply {
                setTextViewText(R.id.widget_count, "$pendingCount 待办")
                setOnClickPendingIntent(R.id.widget_title, context.openMainPendingIntent(appWidgetId * 10 + 1))
                setOnClickPendingIntent(R.id.widget_btn_refresh, broadcastIntent(context, appWidgetId * 10 + 2, ACTION_REFRESH, PI_FLAGS_IMMUTABLE))
                setOnClickPendingIntent(R.id.widget_btn_add, context.openMainPendingIntent(appWidgetId * 10 + 3, MainActivity.ACTION_QUICK_ADD))
                setRemoteAdapter(R.id.widget_task_list, serviceIntent)
                setEmptyView(R.id.widget_task_list, R.id.widget_empty_view)
                setPendingIntentTemplate(R.id.widget_task_list, broadcastIntent(context, appWidgetId * 10 + 4, ACTION_TOGGLE_TASK, toggleFlags))
            }
            appWidgetManager.updateAppWidget(appWidgetId, views)
        }
    }

    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) =
        updateWidgets(context, appWidgetManager, appWidgetIds)

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        when (intent.action) {
            ACTION_TOGGLE_TASK -> intent.getStringExtra(EXTRA_TASK_ID)?.takeIf { it.isNotBlank() }?.let {
                ReminderStore.toggleWidgetTask(context, it)
                refreshAllWidgets(context)
                DdjiNativePlugin.notifyWidgetActionsUpdated()
            }
            ACTION_REFRESH -> refreshAllWidgets(context)
        }
    }
}
