# DD记 Android ProGuard / R8 Rules

# Keep Capacitor plugins and @PluginMethod methods
-keep class com.ddji.app.DdjiNativePlugin { *; }
-keepclasseswithmembers class * extends com.getcapacitor.Plugin {
    @com.getcapacitor.PluginMethod <methods>;
}

# Keep Gson models in com.ddji.app
-keep class com.ddji.app.ScheduledReminder { *; }
-keep class com.ddji.app.WidgetTask { *; }
-keep class com.ddji.app.PendingWidgetAction { *; }
-keepattributes Signature
-keepattributes *Annotation*

# Keep Android components
-keep class com.ddji.app.MainActivity { *; }
-keep class com.ddji.app.AlarmReminderReceiver { *; }
-keep class com.ddji.app.BootRescheduleReceiver { *; }
-keep class com.ddji.app.FocusForegroundService { *; }
-keep class com.ddji.app.TodayWidgetProvider { *; }
-keep class com.ddji.app.TodayWidgetRemoteViewsService { *; }
