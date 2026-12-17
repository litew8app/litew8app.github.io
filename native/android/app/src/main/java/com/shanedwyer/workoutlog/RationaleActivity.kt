package com.shanedwyer.workoutlog

import android.app.Activity
import android.os.Bundle
import android.widget.TextView

class RationaleActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(TextView(this).apply {
            setPadding(64, 160, 64, 64)
            textSize = 18f
            text = "LITEW8 reads your workouts and distance from Health Connect so it can add your runs to your log. " +
                "It never changes anything in Health Connect. Runs it adds are treated like any workout you log: kept in your account if cloud backup is on, and shared with friends only if you choose to."
        })
    }
}
