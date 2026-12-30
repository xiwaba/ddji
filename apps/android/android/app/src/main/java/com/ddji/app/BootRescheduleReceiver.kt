package com.ddji.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class BootRescheduleReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        val now = System.currentTimeMillis()
        val futureReminders = ReminderStore.getReminders(context).filter { it.triggerAtMs > now }
        futureReminders.forEach { AlarmReminderReceiver.scheduleAlarm(context, it) }
        ReminderStore.replaceReminders(context, futureReminders)
    }
}
