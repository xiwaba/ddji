package com.ddji.app

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

internal val PI_FLAGS_IMMUTABLE =
    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE

internal fun Context.openMainPendingIntent(requestCode: Int, action: String? = null): PendingIntent =
    PendingIntent.getActivity(
        this,
        requestCode,
        Intent(this, MainActivity::class.java).apply {
            if (action != null) this.action = action
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
        },
        PI_FLAGS_IMMUTABLE,
    )

internal fun Context.ensureNotificationChannel(
    id: String,
    nameRes: Int,
    descRes: Int,
    importance: Int,
    silent: Boolean = false,
) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (manager.getNotificationChannel(id) != null) return
    val channel = NotificationChannel(id, getString(nameRes), importance).apply {
        description = getString(descRes)
        if (silent) { setSound(null, null); enableVibration(false) }
        else { enableVibration(true); enableLights(true) }
    }
    manager.createNotificationChannel(channel)
}

internal fun Context.buildNotification(
    channelId: String,
    requestCode: Int,
    title: String,
    text: String,
    category: String,
    highPriority: Boolean = true,
    configure: NotificationCompat.Builder.() -> Unit = {},
): Notification = NotificationCompat.Builder(this, channelId)
    .setSmallIcon(R.drawable.ic_notification)
    .setContentTitle(title)
    .setContentText(text)
    .setCategory(category)
    .setPriority(if (highPriority) NotificationCompat.PRIORITY_HIGH else NotificationCompat.PRIORITY_LOW)
    .setContentIntent(openMainPendingIntent(requestCode))
    .apply {
        if (highPriority) { setDefaults(NotificationCompat.DEFAULT_ALL); setAutoCancel(true) }
        else { setOngoing(true); setOnlyAlertOnce(true); setSilent(true) }
        configure()
    }
    .build()

internal fun Context.notifySafely(notificationId: Int, build: () -> Notification) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
        ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
    ) return
    runCatching { NotificationManagerCompat.from(this).notify(notificationId, build()) }
}
