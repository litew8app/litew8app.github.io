package com.shanedwyer.litew8test

import android.os.Bundle
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        Updates.chooseVersion(this) // before the web view starts
        registerPlugin(RunsPlugin::class.java)
        registerPlugin(UpdatesPlugin::class.java)
        super.onCreate(savedInstanceState)
    }
}
