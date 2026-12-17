package com.shanedwyer.litew8test

import android.app.Activity
import android.os.Bundle
import android.util.Log
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.records.DistanceRecord
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.metadata.Metadata
import androidx.health.connect.client.units.Length
import kotlinx.coroutines.runBlocking
import java.time.Instant
import java.time.ZoneOffset
import kotlin.concurrent.thread

class SeedActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        thread {
            try {
                val end = Instant.now().minusSeconds(3600)
                val start = end.minusSeconds(1500)
                runBlocking {
                    HealthConnectClient.getOrCreate(this@SeedActivity).insertRecords(listOf(
                        ExerciseSessionRecord(startTime = start, startZoneOffset = ZoneOffset.UTC, endTime = end, endZoneOffset = ZoneOffset.UTC,
                            metadata = Metadata.manualEntry(), exerciseType = ExerciseSessionRecord.EXERCISE_TYPE_RUNNING, title = "Pretend 5K"),
                        DistanceRecord(startTime = start, startZoneOffset = ZoneOffset.UTC, endTime = end, endZoneOffset = ZoneOffset.UTC,
                            distance = Length.meters(5000.0), metadata = Metadata.manualEntry()),
                    ))
                }
                Log.i("SEED", "added")
            } catch (e: Exception) { Log.e("SEED", "failed", e) }
            runOnUiThread { finish() }
        }
    }
}
