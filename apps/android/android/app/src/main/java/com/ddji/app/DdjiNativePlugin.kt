package com.ddji.app

import android.content.Intent
import android.os.Handler
import android.os.Looper
import androidx.core.content.ContextCompat
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import org.json.JSONObject
import java.lang.ref.WeakReference

@CapacitorPlugin(name = "DdjiNative")
class DdjiNativePlugin : Plugin() {

    companion object {
        private val mainHandler = Handler(Looper.getMainLooper())
        @Volatile private var activeInstance: WeakReference<DdjiNativePlugin>? = null

        private fun dispatch(action: DdjiNativePlugin.() -> Unit) {
            mainHandler.post { activeInstance?.get()?.action() }
        }

        fun notifyQuickAddRequested() = dispatch { emitEvent("quickAddRequested", JSObject().put("action", "quick-add")) }
        fun notifyWidgetActionsUpdated() = dispatch { emitEvent("widgetActionsUpdated") }
    }

    override fun load() { super.load(); activeInstance = WeakReference(this) }

    override fun handleOnDestroy() {
        if (activeInstance?.get() === this) activeInstance = null
        super.handleOnDestroy()
    }

    private fun emitEvent(name: String, data: JSObject = JSObject()) = notifyListeners(name, data)
    private fun PluginCall.str(key: String, fallback: String) = getString(key)?.takeIf { it.isNotBlank() } ?: fallback
    private fun <T> JSArray.mapObjects(transform: (JSONObject) -> T?): List<T> =
        (0 until length()).mapNotNull { optJSONObject(it)?.let(transform) }

    @PluginMethod
    fun scheduleReminder(call: PluginCall) {
        val id = call.getString("id")?.trim()
        val triggerAtMs = call.getLong("triggerAtMs")
        if (id.isNullOrEmpty() || triggerAtMs == null) {
            call.reject("Missing required parameters: id and triggerAtMs")
            return
        }
        val reminder = ScheduledReminder(id, call.str("title", "DD记 提醒"), call.getString("body") ?: "", triggerAtMs)
        ReminderStore.saveReminder(context, reminder)
        val exact = AlarmReminderReceiver.scheduleAlarm(context, reminder)
        call.resolve(JSObject().put("scheduled", true).put("exact", exact))
    }

    @PluginMethod
    fun cancelReminder(call: PluginCall) {
        val id = call.getString("id")?.trim()
        if (id.isNullOrEmpty()) { call.reject("Missing required parameter: id"); return }
        AlarmReminderReceiver.cancelAlarm(context, id)
        ReminderStore.removeReminder(context, id)
        call.resolve(JSObject().put("cancelled", true))
    }

    @PluginMethod
    fun syncReminders(call: PluginCall) {
        val now = System.currentTimeMillis()
        val incoming = (call.getArray("reminders") ?: JSArray()).mapObjects { item ->
            val id = item.optString("id", "").trim()
            val triggerAtMs = item.optLong("triggerAtMs", -1L)
            if (id.isEmpty() || triggerAtMs <= now) null
            else ScheduledReminder(id, item.optString("title", "").ifBlank { "DD记 提醒" }, item.optString("body", ""), triggerAtMs)
        }
        val incomingIds = incoming.mapTo(mutableSetOf()) { it.id }
        ReminderStore.getReminders(context).filter { it.id !in incomingIds }
            .forEach { AlarmReminderReceiver.cancelAlarm(context, it.id) }
        incoming.forEach { AlarmReminderReceiver.scheduleAlarm(context, it) }
        ReminderStore.replaceReminders(context, incoming)
        call.resolve(JSObject().put("count", incoming.size))
    }

    @PluginMethod
    fun startFocusService(call: PluginCall) {
        val intent = Intent(context, FocusForegroundService::class.java).apply {
            action = FocusForegroundService.ACTION_START
            putExtra(FocusForegroundService.EXTRA_TITLE, call.str("title", "番茄专注"))
            putExtra(FocusForegroundService.EXTRA_MODE, call.str("mode", "pomodoro"))
            putExtra(FocusForegroundService.EXTRA_TARGET_END_MS, call.getLong("targetEndMs") ?: 0L)
            putExtra(FocusForegroundService.EXTRA_STARTED_AT_MS, call.getLong("startedAtMs") ?: System.currentTimeMillis())
        }
        ContextCompat.startForegroundService(context, intent)
        call.resolve(JSObject().put("started", true))
    }

    @PluginMethod
    fun stopFocusService(call: PluginCall) {
        context.stopService(Intent(context, FocusForegroundService::class.java))
        call.resolve(JSObject().put("stopped", true))
    }

    @PluginMethod
    fun syncWidgetTasks(call: PluginCall) {
        val tasks = (call.getArray("tasks") ?: JSArray()).mapObjects { item ->
            val id = item.optString("id", "").trim()
            val title = item.optString("title", "").trim()
            if (id.isEmpty() || title.isEmpty()) null
            else WidgetTask(
                id, title,
                dueTime = if (item.isNull("dueTime")) null else item.optString("dueTime", "").ifBlank { null },
                priority = item.optInt("priority", 0),
                completed = item.optBoolean("completed", false),
            )
        }
        ReminderStore.saveWidgetTasks(context, tasks)
        TodayWidgetProvider.refreshAllWidgets(context)
        call.resolve(JSObject().put("count", tasks.size))
    }

    @PluginMethod
    fun consumeWidgetActions(call: PluginCall) {
        val arr = JSArray().apply {
            ReminderStore.consumePendingWidgetActions(context).forEach {
                put(JSObject().put("taskId", it.taskId).put("completed", it.completed).put("timestamp", it.timestamp))
            }
        }
        call.resolve(JSObject().put("actions", arr))
    }

    @PluginMethod
    fun consumeLaunchAction(call: PluginCall) {
        call.resolve(JSObject().put("action", ReminderStore.consumePendingLaunchAction(context) ?: JSONObject.NULL))
    }

    @PluginMethod
    fun setSystemBarStyle(call: PluginCall) {
        val dark = call.getBoolean("dark") ?: false
        activity?.runOnUiThread { (activity as? MainActivity)?.applySystemBarStyle(dark) }
        call.resolve(JSObject().put("ok", true))
    }

    @PluginMethod
    fun getSystemInsets(call: PluginCall) {
        call.resolve(JSObject().put("safeBottomPx", MainActivity.lastSafeBottomPx))
    }
}
