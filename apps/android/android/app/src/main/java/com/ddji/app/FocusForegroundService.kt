package com.ddji.app

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import java.util.Locale
import kotlin.math.max

class FocusForegroundService : Service() {

    companion object {
        const val CHANNEL_ONGOING_ID = "ddji_focus_ongoing"
        const val CHANNEL_DONE_ID = "ddji_focus_done"
        const val ACTION_START = "com.ddji.app.FOCUS_START"
        const val ACTION_STOP = "com.ddji.app.FOCUS_STOP"
        const val EXTRA_TITLE = "title"
        const val EXTRA_MODE = "mode"
        const val EXTRA_TARGET_END_MS = "targetEndMs"
        const val EXTRA_STARTED_AT_MS = "startedAtMs"
        private const val NOTIFICATION_ID_ONGOING = 4001
        private const val NOTIFICATION_ID_DONE = 4002
    }

    private val handler = Handler(Looper.getMainLooper())
    private var focusTitle = "番茄专注"
    private var focusMode = "pomodoro"
    private var targetEndMs = 0L
    private var startedAtMs = 0L

    private val tickRunnable = object : Runnable {
        override fun run() {
            val now = System.currentTimeMillis()
            if (focusMode != "stopwatch" && targetEndMs > 0L && targetEndMs - now <= 0L) {
                onPomodoroFinished()
                return
            }
            notifySafely(NOTIFICATION_ID_ONGOING) { buildOngoingNotification(now) }
            handler.postDelayed(this, 1000L)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopFocusAndExit()
            return START_NOT_STICKY
        }

        val now = System.currentTimeMillis()
        focusTitle = intent?.getStringExtra(EXTRA_TITLE)?.takeIf { it.isNotBlank() } ?: "番茄专注"
        focusMode = intent?.getStringExtra(EXTRA_MODE)?.takeIf { it.isNotBlank() } ?: "pomodoro"
        targetEndMs = intent?.getLongExtra(EXTRA_TARGET_END_MS, 0L) ?: 0L
        startedAtMs = intent?.getLongExtra(EXTRA_STARTED_AT_MS, now) ?: now

        ensureNotificationChannel(
            CHANNEL_ONGOING_ID, R.string.channel_focus_ongoing_name,
            R.string.channel_focus_ongoing_desc, NotificationManager.IMPORTANCE_LOW, silent = true,
        )
        ensureNotificationChannel(
            CHANNEL_DONE_ID, R.string.channel_focus_done_name,
            R.string.channel_focus_done_desc, NotificationManager.IMPORTANCE_HIGH,
        )

        val notification = buildOngoingNotification(now)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(NOTIFICATION_ID_ONGOING, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(NOTIFICATION_ID_ONGOING, notification)
        }

        handler.removeCallbacks(tickRunnable)
        handler.postDelayed(tickRunnable, 1000L)
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        handler.removeCallbacks(tickRunnable)
        super.onDestroy()
    }

    private fun formatTime(totalSeconds: Long): String =
        max(0L, totalSeconds).let { String.format(Locale.US, "%02d:%02d", it / 60L, it % 60L) }

    private fun buildOngoingNotification(nowMs: Long): Notification {
        val statusText = if (focusMode != "stopwatch" && targetEndMs > 0L) {
            "剩余 ${formatTime((targetEndMs - nowMs + 999L) / 1000L)}"
        } else {
            "已专注 ${formatTime((nowMs - startedAtMs) / 1000L)}"
        }
        val stopPendingIntent = PendingIntent.getService(
            this, NOTIFICATION_ID_ONGOING + 1,
            Intent(this, FocusForegroundService::class.java).apply { action = ACTION_STOP },
            PI_FLAGS_IMMUTABLE,
        )
        return buildNotification(
            CHANNEL_ONGOING_ID, NOTIFICATION_ID_ONGOING, focusTitle, statusText,
            NotificationCompat.CATEGORY_PROGRESS, highPriority = false,
        ) {
            addAction(0, getString(R.string.focus_stop_action), stopPendingIntent)
        }
    }

    private fun onPomodoroFinished() {
        handler.removeCallbacks(tickRunnable)
        vibrateOnCompletion()
        notifySafely(NOTIFICATION_ID_DONE) {
            buildNotification(
                CHANNEL_DONE_ID, NOTIFICATION_ID_DONE, "专注完成", "「$focusTitle」已完成，休息一下吧！",
                NotificationCompat.CATEGORY_ALARM,
            )
        }
        stopFocusAndExit()
    }

    private fun vibrateOnCompletion() {
        val pattern = longArrayOf(0L, 300L, 160L, 300L, 160L, 450L)
        runCatching {
            @Suppress("DEPRECATION")
            val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                (getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager)?.defaultVibrator
            } else {
                getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
            } ?: return@runCatching
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                vibrator.vibrate(VibrationEffect.createWaveform(pattern, -1))
            } else {
                @Suppress("DEPRECATION")
                vibrator.vibrate(pattern, -1)
            }
        }
    }

    private fun stopFocusAndExit() {
        handler.removeCallbacks(tickRunnable)
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
    }
}
