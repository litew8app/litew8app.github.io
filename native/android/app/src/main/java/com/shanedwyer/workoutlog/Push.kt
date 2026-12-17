package com.shanedwyer.workoutlog

import android.Manifest
import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

/** Notifications through Google's messaging. The project's public ids come from social.js and are kept for when the app is closed. */
object Push {
    private fun prefs(c: Context) = c.getSharedPreferences("push", Context.MODE_PRIVATE)
    fun setUp(c: Context): Boolean {
        if (FirebaseApp.getApps(c).isNotEmpty()) return true
        val p = prefs(c)
        val app = p.getString("appId", null) ?: return false
        FirebaseApp.initializeApp(c, FirebaseOptions.Builder().setApplicationId(app).setApiKey(p.getString("apiKey", "")!!)
            .setProjectId(p.getString("projectId", "")!!).setGcmSenderId(p.getString("senderId", "")!!).build())
        return true
    }
    fun remember(c: Context, call: PluginCall) {
        val e = prefs(c).edit()
        for (k in listOf("appId", "apiKey", "projectId", "senderId")) e.putString(k, call.getString(k) ?: throw Exception("Missing $k"))
        e.commit()
    }
    fun show(c: Context, title: String, body: String) {
        val m = NotificationManagerCompat.from(c)
        if (Build.VERSION.SDK_INT >= 33 && c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED) return
        c.getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel("friends", "Friends", NotificationManager.IMPORTANCE_HIGH))
        val open = PendingIntent.getActivity(c, 1, Intent(c, MainActivity::class.java).putExtra("notes", true).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        m.notify(1, NotificationCompat.Builder(c, "friends").setSmallIcon(R.drawable.ic_notify).setColor(0xFF6D45F0.toInt())
            .setContentTitle(title).setContentText(body).setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setContentIntent(open).setAutoCancel(true).setPriority(NotificationCompat.PRIORITY_HIGH).build())
    }
}

class App : Application() { override fun onCreate() { super.onCreate(); try { Push.setUp(this) } catch (e: Exception) {} } }

class PushService : FirebaseMessagingService() {
    override fun onMessageReceived(m: RemoteMessage) { m.data["body"]?.let { Push.show(this, m.data["title"] ?: "LITEW8", it) } }
    override fun onNewToken(token: String) {} // the app saves the current token again each time it's opened
}

@CapacitorPlugin(name = "Push", permissions = [Permission(alias = "notify", strings = [Manifest.permission.POST_NOTIFICATIONS])])
class PushPlugin : Plugin() {
    companion object { var openNotes = false }

    private fun allowed() = NotificationManagerCompat.from(context).areNotificationsEnabled()

    @PluginMethod
    fun status(call: PluginCall) {
        val denied = Build.VERSION.SDK_INT >= 33 && getPermissionState("notify") == PermissionState.DENIED
        call.resolve(JSObject().put("allowed", allowed()).put("denied", denied || (Build.VERSION.SDK_INT < 33 && !allowed())).put("openNotes", openNotes))
        openNotes = false
    }

    @PluginMethod
    fun ask(call: PluginCall) {
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notify") != PermissionState.GRANTED) requestPermissionForAlias("notify", call, "asked")
        else call.resolve(JSObject().put("allowed", allowed()))
    }

    @PermissionCallback
    private fun asked(call: PluginCall) { call.resolve(JSObject().put("allowed", allowed())) }

    @PluginMethod
    fun token(call: PluginCall) {
        try {
            Push.remember(context, call); Push.setUp(context)
            FirebaseMessaging.getInstance().token.addOnCompleteListener { t ->
                if (t.isSuccessful) call.resolve(JSObject().put("token", t.result)) else call.reject(t.exception?.message ?: "No token")
            }
        } catch (e: Exception) { call.reject(e.message ?: "Couldn't set up notifications") }
    }

    @PluginMethod
    fun clear(call: PluginCall) { NotificationManagerCompat.from(context).cancel(1); call.resolve() }

    /** For the automatic check only: shows one exactly as a real message would. */
    @PluginMethod
    fun test(call: PluginCall) { if (BuildConfig.DEBUG) Push.show(context, "LITEW8", call.getString("body") ?: "Test"); call.resolve() }
}
