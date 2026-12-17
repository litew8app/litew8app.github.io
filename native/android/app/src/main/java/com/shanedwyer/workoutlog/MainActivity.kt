package com.shanedwyer.workoutlog

import android.content.Intent
import android.os.Bundle
import androidx.activity.OnBackPressedCallback
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        Updates.chooseVersion(this) // before the web view starts
        registerPlugin(RunsPlugin::class.java)
        registerPlugin(UpdatesPlugin::class.java)
        registerPlugin(FilesPlugin::class.java)
        registerPlugin(PushPlugin::class.java)
        super.onCreate(savedInstanceState)
        // Back closes what's open on screen first (native.js: lw8Back), then leaves the app.
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val web = bridge?.webView ?: return
                web.evaluateJavascript("!!(window.lw8Back && window.lw8Back())") { if (it != "true") moveTaskToBack(true) }
            }
        })
        openedFrom(intent)
    }

    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); openedFrom(intent) }

    private fun openedFrom(i: Intent?) {
        if (i?.getBooleanExtra("notes", false) == true) { PushPlugin.openNotes = true; i.removeExtra("notes"); bridge?.triggerWindowJSEvent("lw8notes") }
    }
}
