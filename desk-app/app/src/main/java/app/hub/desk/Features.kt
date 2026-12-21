package app.hub.desk

import android.content.Context
import okhttp3.Call
import okhttp3.Callback
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import java.io.IOException

// Which parts of Hub are switched on (GET /api/desk/features). The last good answer is kept, so a menu opened with Hub offline
// still hides what was off. null = never fetched: every tile shows.
object Features {
    private const val PREFS = "features"
    private const val KEY = "list"
    @Volatile private var live: Set<String>? = null

    // The ids in an answer, or null when it is not one ({"features":[...]}).
    fun parse(body: String?): Set<String>? =
        Regex(""""features"\s*:\s*\[([^\]]*)]""").find(body ?: "")?.groupValues?.get(1)?.let { l -> Regex("\"([a-z]+)\"").findAll(l).map { it.groupValues[1] }.toSet() }

    fun saved(c: Context): Set<String>? = live ?: c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null)?.let { parse(it) }.also { live = it }

    // Hub refuses a call without a same-origin mark, as it does for the other desk calls (WakeService's wake audio).
    fun request(hub: String): Request = Request.Builder().url("$hub/api/desk/features").header("Origin", hub).header("Sec-Fetch-Site", "same-origin").build()

    // Set by the screen that can fetch; the menu calls menuOpened() as it opens, so the NEXT open sees the new list.
    @Volatile var onMenuOpen: (() -> Unit)? = null
    fun menuOpened() { onMenuOpen?.invoke() }

    // Fetch with the signed-in client; a failed fetch changes nothing.
    fun refresh(c: Context, http: OkHttpClient, hub: String) {
        http.newCall(request(hub)).enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) {}
            override fun onResponse(call: Call, response: Response) {
                val body = response.use { if (it.code == 200) it.body?.string() else null }
                val set = parse(body) ?: return
                live = set
                c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, body).apply()
            }
        })
    }
}
