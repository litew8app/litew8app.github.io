package com.shanedwyer.workoutlog

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.core.content.FileProvider
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import org.json.JSONObject
import java.io.File
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import kotlin.concurrent.thread

/**
 * Keeps the app's web files up to date without reinstalling. The website publishes app-files.json (made by
 * native/build-www.mjs): the version, when it was made, the oldest shell it works with, and a checksum per file.
 * Only changed files are downloaded; the rest are copied from the version in use.
 * A new version is on trial until its page calls ready(). After two starts without that, the app goes back to the
 * last version that worked, or to the files built into the app.
 */
object Updates {
    private const val LIST = "app-files.json"
    private val lock = Any()
    private fun prefs(c: Context) = c.getSharedPreferences("updates", Context.MODE_PRIVATE)
    private fun root(c: Context) = File(c.filesDir, "web")
    private fun dir(c: Context, v: String) = File(root(c), v)

    fun chooseVersion(c: Context): String {
        val p = prefs(c)
        val build = c.packageManager.getPackageInfo(c.packageName, 0).lastUpdateTime
        if (p.getLong("build", 0) != build) { // fresh install or new app build: its built-in files are the newest
            root(c).deleteRecursively()
            p.edit().clear().putLong("build", build).commit()
        }
        val trial = p.getString("trial", "")!!
        val next = p.getString("next", "")!!
        val tries = p.getInt("tries", 0)
        val e = p.edit()
        var use = p.getString("good", "")!!
        if (next.isNotEmpty() && File(dir(c, next), LIST).exists()) {
            use = next
            e.putString("trial", next).putInt("tries", 1).putString("next", "").putBoolean("rolledBack", false)
        } else if (trial.isNotEmpty()) {
            if (tries < 2) { use = trial; e.putInt("tries", tries + 1) }
            else e.putString("bad", trial).putString("trial", "").putBoolean("rolledBack", true)
        }
        if (use.isNotEmpty() && !File(dir(c, use), "index.html").exists()) use = ""
        e.putString("running", use).commit()
        val path = if (use.isEmpty()) "" else dir(c, use).absolutePath
        // Capacitor reads this folder when it starts; empty means the files built into the app.
        c.getSharedPreferences("CapWebViewSettings", Context.MODE_PRIVATE).edit().putString("serverBasePath", path).commit()
        return path
    }

    fun ready(c: Context) = synchronized(lock) {
        val p = prefs(c)
        val running = p.getString("running", "")!!
        if (running.isNotEmpty() && p.getString("trial", "") == running) p.edit().putString("good", running).putString("trial", "").putInt("tries", 0).commit()
        val keep = setOf(running, p.getString("good", ""), p.getString("next", ""))
        root(c).listFiles()?.filter { it.name !in keep }?.forEach { it.deleteRecursively() }
    }

    fun rolledBack(c: Context) = prefs(c).getBoolean("rolledBack", false)
    fun running(c: Context) = prefs(c).getString("running", "")!!

    private fun inUse(c: Context, name: String): InputStream {
        val r = running(c)
        return if (r.isEmpty()) c.assets.open("public/$name") else File(dir(c, r), name).inputStream()
    }

    fun open(url: String): HttpURLConnection {
        val h = URL(url).openConnection() as HttpURLConnection
        h.connectTimeout = 10000; h.readTimeout = 30000; h.useCaches = false
        if (h.responseCode != 200) { val code = h.responseCode; h.disconnect(); throw Exception("Server said $code") }
        return h
    }
    private fun get(url: String): ByteArray { val h = open(url); try { return h.inputStream.use { it.readBytes() } } finally { h.disconnect() } }
    private fun sha(b: ByteArray) = MessageDigest.getInstance("SHA-256").digest(b).joinToString("") { "%02x".format(it) }

    /** "waiting" = version ready for the next start ("" = nothing new); "shell" = true when a newer app build is needed first. */
    fun check(c: Context, shell: Long): JSObject = synchronized(lock) {
        val p = prefs(c)
        val raw = get(BuildConfig.UPDATE_BASE + LIST + "?t=" + System.currentTimeMillis())
        val info = JSONObject(String(raw))
        val mine = JSONObject(String(inUse(c, LIST).use { it.readBytes() }))
        val v = info.getString("v")
        require(v.matches(Regex("[0-9A-Za-z-][0-9A-Za-z.-]{0,60}"))) { "Bad version name" }
        val waiting = p.getString("next", "")!!
        val out = JSObject().put("shell", false).put("waiting", waiting)
        if (v == mine.getString("v") || info.getLong("t") <= mine.getLong("t") || v == p.getString("bad", "") || v == waiting) return out
        if (info.optLong("minShell", 1) > shell) return out.put("shell", true)
        val tmp = File(root(c), "$v.part").apply { deleteRecursively(); mkdirs() }
        val files = info.getJSONObject("files")
        val have = mine.getJSONObject("files")
        for (name in files.keys()) {
            require(name.matches(Regex("[0-9A-Za-z_-][0-9A-Za-z_.-]*(/[0-9A-Za-z_-][0-9A-Za-z_.-]*)*"))) { "Bad file name" }
            val want = files.getString(name)
            val to = File(tmp, name).apply { parentFile!!.mkdirs() }
            if (have.optString(name) == want) inUse(c, name).use { i -> to.outputStream().use { i.copyTo(it) } }
            else {
                val data = get(BuildConfig.UPDATE_BASE + name + "?v=" + want.take(12))
                if (sha(data) != want) { tmp.deleteRecursively(); throw Exception("still publishing") }
                to.writeBytes(data)
            }
        }
        File(tmp, LIST).writeBytes(raw)
        dir(c, v).deleteRecursively()
        if (!tmp.renameTo(dir(c, v))) throw Exception("Couldn't save the update")
        p.edit().putString("next", v).commit()
        return out.put("waiting", v)
    }
}

@CapacitorPlugin(name = "Updates")
class UpdatesPlugin : Plugin() {
    private val build get() = androidx.core.content.pm.PackageInfoCompat.getLongVersionCode(context.packageManager.getPackageInfo(context.packageName, 0))

    @PluginMethod
    fun ready(call: PluginCall) {
        Updates.ready(context)
        call.resolve(JSObject().put("rolledBack", Updates.rolledBack(context)).put("running", Updates.running(context)).put("build", build))
    }

    @PluginMethod
    fun check(call: PluginCall) {
        thread { try { call.resolve(Updates.check(context, build)) } catch (e: Exception) { call.reject(e.message ?: "Couldn't check") } }
    }

    /** Loads the waiting version now. */
    @PluginMethod
    fun apply(call: PluginCall) {
        val path = Updates.chooseVersion(context)
        call.resolve()
        activity.runOnUiThread { if (path.isEmpty()) bridge.setServerAssetPath("public") else bridge.setServerBasePath(path) }
    }

    /** Downloads a new app build from this project's Releases page and opens Android's installer, which asks the person to confirm. */
    @PluginMethod
    fun install(call: PluginCall) {
        val url = call.getString("url") ?: ""
        if (!url.startsWith("https://github.com/litew8app/litew8app.github.io/releases/download/")) { call.reject("Not a LITEW8 download"); return }
        if (!context.packageManager.canRequestPackageInstalls()) {
            activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + context.packageName)))
            call.resolve(JSObject().put("allow", true)); return
        }
        thread {
            try {
                val f = File(context.cacheDir, "out/LITEW8.apk").apply { parentFile!!.mkdirs() }
                val h = Updates.open(url)
                h.inputStream.use { i -> f.outputStream().use { i.copyTo(it) } }
                val uri = FileProvider.getUriForFile(context, context.packageName + ".fileprovider", f)
                activity.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
                call.resolve(JSObject().put("allow", false))
            } catch (e: Exception) { call.reject(e.message ?: "Couldn't download") }
        }
    }
}
