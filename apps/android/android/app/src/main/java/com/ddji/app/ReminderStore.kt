package com.ddji.app

import android.content.Context
import android.content.SharedPreferences
import com.google.gson.Gson
import com.google.gson.reflect.TypeToken

data class ScheduledReminder(val id: String, val title: String, val body: String, val triggerAtMs: Long)
data class WidgetTask(val id: String, val title: String, val dueTime: String? = null, val priority: Int = 0, val completed: Boolean = false)
data class PendingWidgetAction(val taskId: String, val completed: Boolean, val timestamp: Long)

object ReminderStore {
    private const val PREFS_NAME = "ddji_native_store"
    private const val KEY_REMINDERS = "scheduled_reminders"
    private const val KEY_WIDGET_TASKS = "widget_tasks"
    private const val KEY_PENDING_WIDGET_ACTIONS = "pending_widget_actions"
    private const val KEY_PENDING_LAUNCH_ACTION = "pending_launch_action"

    private val gson = Gson()

    private fun prefs(context: Context): SharedPreferences =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    private fun edit(context: Context, block: SharedPreferences.Editor.() -> Unit) =
        prefs(context).edit().apply(block).apply()

    private fun <T> readList(context: Context, key: String, itemClass: Class<T>): List<T> {
        val raw = prefs(context).getString(key, null) ?: return emptyList()
        val type = TypeToken.getParameterized(List::class.java, itemClass).type
        return runCatching { gson.fromJson<List<T>>(raw, type) ?: emptyList() }.getOrDefault(emptyList())
    }

    private fun writeJson(context: Context, key: String, value: Any) = edit(context) { putString(key, gson.toJson(value)) }

    @Synchronized fun getReminders(context: Context): List<ScheduledReminder> = readList(context, KEY_REMINDERS, ScheduledReminder::class.java)
    @Synchronized fun saveReminder(context: Context, reminder: ScheduledReminder) = replaceReminders(context, getReminders(context).filterNot { it.id == reminder.id } + reminder)
    @Synchronized fun removeReminder(context: Context, id: String) = replaceReminders(context, getReminders(context).filterNot { it.id == id })
    @Synchronized fun replaceReminders(context: Context, reminders: List<ScheduledReminder>) = writeJson(context, KEY_REMINDERS, reminders)

    @Synchronized fun getWidgetTasks(context: Context): List<WidgetTask> = readList(context, KEY_WIDGET_TASKS, WidgetTask::class.java)
    @Synchronized fun saveWidgetTasks(context: Context, tasks: List<WidgetTask>) = writeJson(context, KEY_WIDGET_TASKS, tasks)

    @Synchronized
    fun toggleWidgetTask(context: Context, taskId: String): WidgetTask? {
        val tasks = getWidgetTasks(context).toMutableList()
        val index = tasks.indexOfFirst { it.id == taskId }.takeIf { it >= 0 } ?: return null
        val toggled = tasks[index].copy(completed = !tasks[index].completed)
        tasks[index] = toggled
        saveWidgetTasks(context, tasks)
        val actions = getPendingWidgetActions(context).filterNot { it.taskId == taskId } +
            PendingWidgetAction(taskId, toggled.completed, System.currentTimeMillis())
        writeJson(context, KEY_PENDING_WIDGET_ACTIONS, actions)
        return toggled
    }

    @Synchronized fun getPendingWidgetActions(context: Context): List<PendingWidgetAction> =
        readList(context, KEY_PENDING_WIDGET_ACTIONS, PendingWidgetAction::class.java)

    @Synchronized fun consumePendingWidgetActions(context: Context): List<PendingWidgetAction> =
        getPendingWidgetActions(context).also { if (it.isNotEmpty()) edit(context) { remove(KEY_PENDING_WIDGET_ACTIONS) } }

    @Synchronized fun setPendingLaunchAction(context: Context, action: String?) = edit(context) {
        if (action.isNullOrBlank()) remove(KEY_PENDING_LAUNCH_ACTION) else putString(KEY_PENDING_LAUNCH_ACTION, action)
    }

    @Synchronized fun consumePendingLaunchAction(context: Context): String? =
        prefs(context).getString(KEY_PENDING_LAUNCH_ACTION, null)?.also { edit(context) { remove(KEY_PENDING_LAUNCH_ACTION) } }
}
