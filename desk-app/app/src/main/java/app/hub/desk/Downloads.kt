package app.hub.desk

import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.provider.MediaStore
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.IOException

private const val MAX_BYTES = 100L * 1024 * 1024

// Only a design file from the paired Hub is saved. HttpUrl resolves "..", so the path checked is the path asked for.
fun maySave(url: String, hub: String): Boolean {
    val u = url.toHttpUrlOrNull() ?: return false
    val h = hub.toHttpUrlOrNull() ?: return false
    return u.scheme == h.scheme && u.host == h.host && u.port == h.port && u.encodedPath.startsWith("/api/part-jobs/") && u.encodedPath.contains("/file/")
}

// The bare file name, or null when it is not one this app saves.
fun saveName(contentDisposition: String?, url: String): String? {
    val given = contentDisposition?.let { Regex("filename=(?:\"([^\"]*)\"|([^;]+))").find(it) }?.let { m -> m.groupValues[1].ifEmpty { m.groupValues[2].trim() } }
    val name = (given ?: url.toHttpUrlOrNull()?.pathSegments?.last() ?: return null).substringAfterLast('/').substringAfterLast('\\')
    return name.takeIf { it.length <= 80 && !it.startsWith(".") && (it.endsWith(".3mf") || it.endsWith(".txt")) }
}

fun mimeOf(name: String) = if (name.endsWith(".txt")) "text/plain" else "application/octet-stream" // a type Android knows would add its own ending

// Into Downloads, hidden until whole. A failed write leaves no row. Blocks: call off the main thread.
fun saveToDownloads(context: Context, client: OkHttpClient, url: String, name: String): Uri {
    client.newCall(Request.Builder().url(url).build()).execute().use { res ->
        val body = res.body ?: throw IOException("empty")
        if (!res.isSuccessful || body.contentLength() > MAX_BYTES) throw IOException("refused ${res.code}")
        val resolver = context.contentResolver
        val values = ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, name)
            put(MediaStore.Downloads.MIME_TYPE, mimeOf(name))
            put(MediaStore.Downloads.IS_PENDING, 1)
        }
        val row = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: throw IOException("no row")
        try {
            resolver.openOutputStream(row)!!.use { out ->
                val buf = ByteArray(64 * 1024)
                var total = 0L
                body.byteStream().use { input ->
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        total += n
                        if (total > MAX_BYTES) throw IOException("too big")
                        out.write(buf, 0, n)
                    }
                }
            }
            resolver.update(row, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null)
        } catch (e: Exception) {
            resolver.delete(row, null, null)
            throw e
        }
        return row
    }
}
