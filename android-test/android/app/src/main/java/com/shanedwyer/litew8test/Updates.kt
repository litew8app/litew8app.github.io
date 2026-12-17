package com.shanedwyer.litew8test

import android.content.Context
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import kotlin.concurrent.thread

/**
 * Swaps the app's web files without reinstalling the app.
 * A new version is on trial until its page calls ready(). If it never does, the next start goes back to the last
 * version that worked (or the copy built into the app).
 */
object Updates {
    const val BASE = "https://raw.githubusercontent.com/litew8app/litew8app.github.io/android-test/android-test/www/"
    private fun prefs(c: Context) = c.getSharedPreferences("updates", Context.MODE_PRIVATE)
    private fun root(c: Context) = File(c.filesDir, "web")
    fun dir(c: Context, v: String) = File(root(c), v)

    fun chooseVersion(c: Context) {
        val p = prefs(c)
        val build = c.packageManager.getPackageInfo(c.packageName, 0).lastUpdateTime
        if (p.getLong("build", 0) != build) { // fresh install or new app build: its built-in files win
            root(c).deleteRecursively()
            p.edit().clear().putLong("build", build).commit()
        }
        val trial = p.getString("trial", "")!!
        val next = p.getString("next", "")!!
        val e = p.edit()
        var use = p.getString("good", "")!!
        if (trial.isNotEmpty()) {
            e.putString("bad", trial).putString("trial", "").putBoolean("rolledBack", true)
        }
        if (next.isNotEmpty() && next != trial) {
            use = next
            e.putString("trial", next).putBoolean("rolledBack", false)
        }
        e.putString("next", "").putString("running", use).commit()
        // Capacitor reads this folder when it starts; empty means the files built into the app.
        c.getSharedPreferences("CapWebViewSettings", Context.MODE_PRIVATE).edit()
            .putString("serverBasePath", if (use.isEmpty()) "" else dir(c, use).absolutePath).commit()
    }

    fun ready(c: Context) {
        val p = prefs(c)
        val running = p.getString("running", "")!!
        if (p.getString("trial", "") == running && running.isNotEmpty()) {
            p.edit().putString("good", running).putString("trial", "").commit()
            root(c).listFiles()?.filter { it.name != running && it.name != p.getString("next", "") }?.forEach { it.deleteRecursively() }
        }
    }

    fun rolledBack(c: Context) = prefs(c).getBoolean("rolledBack", false)

    private fun get(url: String): ByteArray {
        val h = URL(url).openConnection() as HttpURLConnection
        h.connectTimeout = 8000; h.readTimeout = 15000; h.useCaches = false
        try {
            if (h.responseCode != 200) throw Exception("Server said ${h.responseCode}")
            return h.inputStream.use { it.readBytes() }
        } finally { h.disconnect() }
    }

    /** Returns the version waiting for the next start, or "" when there's nothing new. */
    fun check(c: Context, current: String): String {
        val p = prefs(c)
        val info = JSONObject(String(get(BASE + "version.json?t=" + System.currentTimeMillis())))
        val v = info.getString("version")
        require(v.matches(Regex("[0-9A-Za-z.-]{1,40}")) && !v.contains("..")) { "Bad version name" }
        if (v == current || v == p.getString("bad", "")) return ""
        if (v == p.getString("next", "")) return v
        val tmp = File(root(c), "$v.part").apply { deleteRecursively(); mkdirs() }
        val files = info.getJSONObject("files")
        for (name in files.keys()) {
            require(name.matches(Regex("[0-9A-Za-z_-]+(\\.[0-9A-Za-z_-]+)+"))) { "Bad file name" }
            val data = get(BASE + name + "?v=" + v)
            val sum = MessageDigest.getInstance("SHA-256").digest(data).joinToString("") { "%02x".format(it) }
            if (sum != files.getString(name)) throw Exception("The new version is still being published. Try again in a few minutes.")
            File(tmp, name).writeBytes(data)
        }
        dir(c, v).deleteRecursively()
        if (!tmp.renameTo(dir(c, v))) throw Exception("Couldn't save the update")
        p.edit().putString("next", v).commit()
        return v
    }
}

@CapacitorPlugin(name = "Updates")
class UpdatesPlugin : Plugin() {
    @PluginMethod
    fun ready(call: PluginCall) {
        Updates.ready(context)
        val info = context.packageManager.getPackageInfo(context.packageName, 0)
        call.resolve(JSObject().put("rolledBack", Updates.rolledBack(context)).put("shell", info.versionName))
    }

    @PluginMethod
    fun check(call: PluginCall) {
        val current = call.getString("current") ?: ""
        thread {
            try { call.resolve(JSObject().put("waiting", Updates.check(context, current))) }
            catch (e: Exception) { call.reject(e.message ?: "Couldn't check") }
        }
    }

    /** Starts over so the waiting version loads, same as closing and reopening. */
    @PluginMethod
    fun restart(call: PluginCall) {
        val i = context.packageManager.getLaunchIntentForPackage(context.packageName)!!
        activity.startActivity(android.content.Intent.makeRestartActivityTask(i.component))
        Runtime.getRuntime().exit(0)
    }
}
