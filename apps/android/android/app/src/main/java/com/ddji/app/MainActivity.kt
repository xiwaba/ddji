package com.ddji.app

import android.content.Intent
import android.os.Bundle
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {
    companion object {
        const val ACTION_QUICK_ADD = "com.ddji.app.ACTION_QUICK_ADD"
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(DdjiNativePlugin::class.java)
        super.onCreate(savedInstanceState)
        handleLaunchIntent(intent)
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
