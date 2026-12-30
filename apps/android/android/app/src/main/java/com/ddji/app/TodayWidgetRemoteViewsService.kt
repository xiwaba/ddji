package com.ddji.app

import android.content.Context
import android.content.Intent
import android.graphics.Paint
import android.os.Binder
import android.view.View
import android.widget.RemoteViews
import android.widget.RemoteViewsService

class TodayWidgetRemoteViewsService : RemoteViewsService() {
    override fun onGetViewFactory(intent: Intent): RemoteViewsFactory =
        TodayWidgetViewsFactory(applicationContext)
}

private class TodayWidgetViewsFactory(private val context: Context) : RemoteViewsService.RemoteViewsFactory {
    private var tasks: List<WidgetTask> = emptyList()

    override fun onCreate() {
        tasks = ReminderStore.getWidgetTasks(context)
    }

    override fun onDataSetChanged() {
        val token = Binder.clearCallingIdentity()
        try {
            tasks = ReminderStore.getWidgetTasks(context)
        } finally {
            Binder.restoreCallingIdentity(token)
        }
    }

    override fun onDestroy() { tasks = emptyList() }
    override fun getCount(): Int = tasks.size
    override fun getLoadingView(): RemoteViews? = null
    override fun getViewTypeCount(): Int = 1
    override fun hasStableIds(): Boolean = true
    override fun getItemId(position: Int): Long =
        tasks.getOrNull(position)?.id?.hashCode()?.toLong() ?: position.toLong()

    override fun getViewAt(position: Int): RemoteViews {
        val views = RemoteViews(context.packageName, R.layout.widget_today_item)
        val task = tasks.getOrNull(position) ?: return views

        val accentColor = when {
            task.completed -> 0xFF94A3B8.toInt()
            task.priority >= 3 -> 0xFFEF4444.toInt()
            task.priority == 2 -> 0xFFF59E0B.toInt()
            task.priority == 1 -> 0xFF3B82F6.toInt()
            else -> 0xFF64748B.toInt()
        }
        val titleColor = if (task.completed) 0xFF94A3B8.toInt() else 0xFF0F172A.toInt()
        val paintFlags = Paint.ANTI_ALIAS_FLAG or if (task.completed) Paint.STRIKE_THRU_TEXT_FLAG else 0
        val due = task.dueTime?.trim().orEmpty()
        val fillInIntent = Intent().putExtra(TodayWidgetProvider.EXTRA_TASK_ID, task.id)

        return views.apply {
            setTextViewText(R.id.widget_item_check, if (task.completed) "☑" else "☐")
            setTextColor(R.id.widget_item_check, accentColor)
            setTextViewText(R.id.widget_item_title, task.title)
            setTextColor(R.id.widget_item_title, titleColor)
            setInt(R.id.widget_item_title, "setPaintFlags", paintFlags)

            setViewVisibility(R.id.widget_item_due, if (due.isNotEmpty()) View.VISIBLE else View.GONE)
            if (due.isNotEmpty()) setTextViewText(R.id.widget_item_due, due)

            val showPriority = task.priority in 1..3 && !task.completed
            setViewVisibility(R.id.widget_item_priority, if (showPriority) View.VISIBLE else View.GONE)
            if (showPriority) {
                setTextViewText(R.id.widget_item_priority, "P${task.priority}")
                setTextColor(R.id.widget_item_priority, accentColor)
            }

            setOnClickFillInIntent(R.id.widget_item_root, fillInIntent)
            setOnClickFillInIntent(R.id.widget_item_check, fillInIntent)
        }
    }
}
