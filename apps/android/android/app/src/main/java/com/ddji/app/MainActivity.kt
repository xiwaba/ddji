package com.ddji.app

import android.content.Intent
import android.content.res.Configuration
import android.os.Bundle
import android.view.View
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {
    companion object {
        const val ACTION_QUICK_ADD = "com.ddji.app.ACTION_QUICK_ADD"
        @Volatile var lastSafeBottomPx: Int = 0
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(DdjiNativePlugin::class.java)
        super.onCreate(savedInstanceState)
        setupEdgeToEdgeInsets()
        handleLaunchIntent(intent)
    }

    private fun setupEdgeToEdgeInsets() {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        val nightMode = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        applySystemBarStyle(nightMode)

        val contentView = findViewById<View>(android.R.id.content)
        ViewCompat.setOnApplyWindowInsetsListener(contentView) { view, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            val imeOpen = insets.isVisible(WindowInsetsCompat.Type.ime()) || ime.bottom > bars.bottom
            val bottomPad = if (imeOpen) ime.bottom else 0
            view.setPadding(bars.left, bars.top, bars.right, bottomPad)
            val density = resources.displayMetrics.density.coerceAtLeast(1f)
            val safeBottomPx = if (imeOpen) 0 else (bars.bottom / density).toInt()
            if (!imeOpen) lastSafeBottomPx = safeBottomPx
            bridge?.webView?.post {
                bridge?.webView?.evaluateJavascript(
                    "document.documentElement.style.setProperty('--dd-safe-bottom','${safeBottomPx}px');" +
                        "document.documentElement.classList.toggle('dd-ime-open',${imeOpen});" +
                        "window.dispatchEvent(new CustomEvent('ddji-ime',{detail:{open:${imeOpen}}}));",
                    null
                )
            }
            WindowInsetsCompat.CONSUMED
        }
        ViewCompat.requestApplyInsets(contentView)
    }

    fun applySystemBarStyle(dark: Boolean) {
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.isAppearanceLightStatusBars = !dark
        controller.isAppearanceLightNavigationBars = !dark
        window.decorView.setBackgroundColor(if (dark) 0xFF12151B.toInt() else 0xFFF4F6FA.toInt())
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleLaunchIntent(intent)
    }

    private fun handleLaunchIntent(intent: Intent?) {
        if (intent?.action == ACTION_QUICK_ADD) {
            ReminderStore.setPendingLaunchAction(this, "quick-add")
            DdjiNativePlugin.notifyQuickAddRequested()
        }
    }
}
