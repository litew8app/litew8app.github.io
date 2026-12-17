package com.shanedwyer.workoutlog

import android.content.Intent
import android.net.Uri
import androidx.activity.result.ActivityResultLauncher
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.DistanceRecord
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.request.AggregateRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import java.time.Duration
import java.time.Instant

/** Reads workouts from Health Connect. Read only. native.js turns them into workouts. */
@CapacitorPlugin(name = "Runs")
class RunsPlugin : Plugin() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val needed = setOf(
        HealthPermission.getReadPermission(ExerciseSessionRecord::class),
        HealthPermission.getReadPermission(DistanceRecord::class),
    )
    private lateinit var ask: ActivityResultLauncher<Set<String>>
    private var waiting: PluginCall? = null

    override fun load() {
        ask = bridge.registerForActivityResult(PermissionController.createRequestPermissionResultContract()) { granted ->
            waiting?.resolve(JSObject().put("granted", granted.containsAll(needed)))
            waiting = null
        }
    }

    override fun handleOnDestroy() { scope.cancel() }

    private fun work(call: PluginCall, block: suspend () -> JSObject) {
        scope.launch {
            try { call.resolve(block()) } catch (e: Exception) { call.reject(e.message ?: e.javaClass.simpleName) }
        }
    }

    @PluginMethod
    fun status(call: PluginCall) = work(call) {
        val sdk = HealthConnectClient.getSdkStatus(context)
        val out = JSObject()
        out.put("health", when (sdk) {
            HealthConnectClient.SDK_AVAILABLE -> "ready"
            HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED -> "install"
            else -> "unsupported"
        })
        out.put("granted", sdk == HealthConnectClient.SDK_AVAILABLE &&
            HealthConnectClient.getOrCreate(context).permissionController.getGrantedPermissions().containsAll(needed))
        out
    }

    @PluginMethod
    fun connect(call: PluginCall) {
        activity.runOnUiThread {
            try { waiting = call; ask.launch(needed) } catch (e: Exception) { waiting = null; call.reject(e.message ?: "Couldn't open Health Connect") }
        }
    }

    @PluginMethod
    fun installHealthConnect(call: PluginCall) {
        try {
            activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=com.google.android.apps.healthdata")))
            call.resolve()
        } catch (e: Exception) { call.reject("Couldn't open the Play Store") }
    }

    @PluginMethod
    fun list(call: PluginCall) = work(call) {
        val hc = HealthConnectClient.getOrCreate(context)
        val now = Instant.now()
        val found = hc.readRecords(ReadRecordsRequest(
            recordType = ExerciseSessionRecord::class,
            timeRangeFilter = TimeRangeFilter.between(now.minus(Duration.ofDays(30)), now),
            ascendingOrder = false,
            pageSize = 50,
        )).records
        val rows = JSArray()
        for (s in found) {
            // Only count distance written by the same app, so a step counter can't inflate the run.
            val sum = hc.aggregate(AggregateRequest(
                metrics = setOf(DistanceRecord.DISTANCE_TOTAL, ExerciseSessionRecord.EXERCISE_DURATION_TOTAL),
                timeRangeFilter = TimeRangeFilter.between(s.startTime, s.endTime),
                dataOriginFilter = setOf(s.metadata.dataOrigin),
            ))
            var meters = sum[DistanceRecord.DISTANCE_TOTAL]?.inMeters ?: 0.0
            // The total can lag behind or be missing; the pieces it's made from are the truth.
            if (meters <= 0.0) meters = hc.readRecords(ReadRecordsRequest(
                recordType = DistanceRecord::class,
                timeRangeFilter = TimeRangeFilter.between(s.startTime, s.endTime),
                dataOriginFilter = setOf(s.metadata.dataOrigin),
                pageSize = 5000,
            )).records.sumOf { it.distance.inMeters }
            rows.put(JSObject()
                .put("id", s.metadata.id)
                .put("app", s.metadata.dataOrigin.packageName)
                .put("type", ExerciseSessionRecord.EXERCISE_TYPE_INT_TO_STRING_MAP[s.exerciseType] ?: "workout")
                .put("title", s.title ?: "")
                .put("start", s.startTime.toEpochMilli())
                .put("elapsedSec", Duration.between(s.startTime, s.endTime).seconds)
                .put("activeSec", sum[ExerciseSessionRecord.EXERCISE_DURATION_TOTAL]?.seconds ?: 0L)
                .put("meters", meters))
        }
        JSObject().put("items", rows)
    }
}
