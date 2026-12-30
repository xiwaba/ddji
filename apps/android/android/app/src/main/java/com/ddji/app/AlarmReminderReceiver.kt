package com.ddji.app

import android.app.AlarmManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat

class AlarmReminderReceiver : BroadcastReceiver() {

    companion object {
        const val CHANNEL_ID = "ddji_reminders"
        const val ACTION_FIRE_REMINDER = "com.ddji.app.ACTION_FIRE_REMINDER"
        const val EXTRA_ID = "reminder_id"
        const val EXTRA_TITLE = "reminder_title"
        const val EXTRA_BODY = "reminder_body"

        private fun alarmManager(context: Context) =
            context.applicationContext.getSystemService(Context.ALARM_SERVICE) as AlarmManager

        private fun buildAlarmIntent(context: Context, id: String, title: String = "", body: String = ""): Intent =
            Intent(context, AlarmReminderReceiver::class.java).apply {
                action = ACTION_FIRE_REMINDER
                data = Uri.parse("ddji://reminder/${Uri.encode(id)}")
                putExtra(EXTRA_ID, id)
                putExtra(EXTRA_TITLE, title)
                putExtra(EXTRA_BODY, body)
            }

        fun scheduleAlarm(context: Context, reminder: ScheduledReminder): Boolean {
            val app = context.applicationContext
            val am = alarmManager(app)
            val pi = PendingIntent.getBroadcast(
                app, reminder.id.hashCode(), buildAlarmIntent(app, reminder.id, reminder.title, reminder.body), PI_FLAGS_IMMUTABLE,
            )
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms()) {
                try {
                    am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, reminder.triggerAtMs, pi)
                    return true
                } catch (_: SecurityException) {
                    // Fallback to inexact alarm below
                }
            }
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, reminder.triggerAtMs, pi)
            return false
        }

        fun cancelAlarm(context: Context, id: String) {
            val app = context.applicationContext
            PendingIntent.getBroadcast(
                app, id.hashCode(), buildAlarmIntent(app, id),
                PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE,
            )?.let { alarmManager(app).cancel(it); it.cancel() }
        }

        fun ensureChannel(context: Context) = context.ensureNotificationChannel(
            CHANNEL_ID, R.string.channel_reminders_name, R.string.channel_reminders_desc, NotificationManager.IMPORTANCE_HIGH,
        )
    }

    override fun onReceive(context: Context, intent: Intent) {
        val id = intent.getStringExtra(EXTRA_ID) ?: return
        val title = intent.getStringExtra(EXTRA_TITLE)?.takeIf { it.isNotBlank() } ?: "DD记 提醒"
        val body = intent.getStringExtra(EXTRA_BODY) ?: ""

        ReminderStore.removeReminder(context, id)
        ensureChannel(context)

        context.notifySafely(id.hashCode()) {
            context.buildNotification(
                CHANNEL_ID, id.hashCode(), title, body.ifBlank { "你有一条待办任务到期" },
                NotificationCompat.CATEGORY_REMINDER,
            ) {
                if (body.isNotBlank()) setStyle(NotificationCompat.BigTextStyle().bigText(body))
            }
        }
    }
}
