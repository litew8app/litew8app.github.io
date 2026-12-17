package com.shanedwyer.litew8test

import android.app.Activity
import android.os.Bundle
import android.widget.TextView

class RationaleActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(TextView(this).apply {
            setPadding(64, 160, 64, 64)
            textSize = 18f
            text = "LITEW8 Test reads your workouts and distance only to show them on this phone. " +
                "It never sends them anywhere and never changes them."
        })
    }
}
