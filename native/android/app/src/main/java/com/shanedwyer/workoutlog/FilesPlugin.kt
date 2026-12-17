package com.shanedwyer.workoutlog

import android.content.ContentValues
import android.content.Intent
import android.os.Build
import android.provider.MediaStore
import android.util.Base64
import androidx.core.content.FileProvider
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File
import kotlin.concurrent.thread

/** Saves to Downloads and opens Android's share menu. Files arrive in pieces, so a big backup doesn't need one huge message. */
@CapacitorPlugin(name = "Files")
class FilesPlugin : Plugin() {
    private fun file(call: PluginCall): File {
        val name = (call.getString("name") ?: "file").replace(Regex("[^0-9A-Za-z._ -]"), "").trimStart('.').ifEmpty { "file" }
        return File(context.cacheDir, "out/$name").apply { parentFile!!.mkdirs() }
    }

    @PluginMethod
    fun piece(call: PluginCall) {
        try {
            val f = file(call)
            if (call.getBoolean("first") == true) f.delete()
            f.appendBytes(Base64.decode(call.getString("data") ?: "", Base64.DEFAULT))
            call.resolve()
        } catch (e: Exception) { call.reject(e.message ?: "Couldn't write the file") }
    }

    @PluginMethod
    fun save(call: PluginCall) {
        thread {
            try {
                val f = file(call)
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) { share(call); return@thread } // older phones: pick where it goes
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, f.name)
                    put(MediaStore.Downloads.MIME_TYPE, call.getString("type") ?: "application/octet-stream")
                }
                val uri = context.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: throw Exception("No Downloads folder")
                context.contentResolver.openOutputStream(uri)!!.use { o -> f.inputStream().use { it.copyTo(o) } }
                f.delete()
                call.resolve(JSObject().put("shared", false))
            } catch (e: Exception) { call.reject(e.message ?: "Couldn't save the file") }
        }
    }

    @PluginMethod
    fun share(call: PluginCall) {
        try {
            val uri = FileProvider.getUriForFile(context, context.packageName + ".fileprovider", file(call))
            val send = Intent(Intent.ACTION_SEND).setType(call.getString("type") ?: "application/octet-stream")
                .putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            send.clipData = android.content.ClipData.newRawUri("", uri)
            activity.startActivity(Intent.createChooser(send, call.getString("title") ?: "Share"))
            call.resolve(JSObject().put("shared", true))
        } catch (e: Exception) { call.reject(e.message ?: "Couldn't share") }
    }
}
