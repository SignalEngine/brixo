package app.hub.desk

import android.content.Context
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.request.AggregateRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import java.io.IOException
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.ZoneId
import java.time.ZonedDateTime
import java.util.concurrent.TimeUnit

// Today's steps and last night's sleep, from Health Connect to the paired brain. Only the totals leave the phone.
// A phone without both read permissions posts nothing: the brain is never told "not connected".
object HealthSync {
    val PERMISSIONS = setOf(HealthPermission.getReadPermission(StepsRecord::class), HealthPermission.getReadPermission(SleepSessionRecord::class))
    const val BACKGROUND = "android.permission.health.READ_HEALTH_DATA_IN_BACKGROUND"
    private val scope = CoroutineScope(Dispatchers.IO)
    private val http by lazy { OkHttpClient.Builder().callTimeout(10, TimeUnit.SECONDS).build() } // signed per call with the pairing snapshot, not the live bearer

    fun installed(c: Context) = HealthConnectClient.getSdkStatus(c) == HealthConnectClient.SDK_AVAILABLE

    suspend fun granted(c: Context) = installed(c) && HealthConnectClient.getOrCreate(c).permissionController.getGrantedPermissions().containsAll(PERMISSIONS)

    // Every 30 min, even with the app closed, once the phone has a network. KEEP: a second call does not restart the clock.
    fun schedule(c: Context) {
        val every = PeriodicWorkRequestBuilder<HealthWorker>(30, TimeUnit.MINUTES).setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()).build()
        WorkManager.getInstance(c.applicationContext).enqueueUniquePeriodicWork("health", ExistingPeriodicWorkPolicy.KEEP, every)
    }

    // One post now (the app is open, or the permission was just given). Posts only with both read permissions.
    fun now(c: Context): Job { val app = c.applicationContext; return scope.launch { try { if (installed(app)) post(app, HealthConnectClient.getOrCreate(app).permissionController.getGrantedPermissions()) } catch (e: CancellationException) { throw e } catch (e: Exception) { android.util.Log.w("brixo", "health post failed: ${e.javaClass.simpleName}") } } }

    fun last(c: Context): String? = c.getSharedPreferences("health", Context.MODE_PRIVATE).getString("health_last", null)
    private fun record(c: Context, v: String) = c.getSharedPreferences("health", Context.MODE_PRIVATE).edit().putString("health_last", v).apply()

    // A failure (no brain, Health Connect refusing a read) does nothing but leave a status line: the next run tries again.
    private fun note(c: Context, p: Pairing, v: String) { if (sendTo(Server.pairing, p)) record(c, v) } // the status belongs to the pairing it was measured against

    suspend fun post(c: Context, granted: Set<String>, fromWorker: Boolean = false) {
        val p = Server.pairing ?: return // one snapshot: URL, token and the status all belong to this pairing
        if (!shouldPost(true, granted)) return
        try {
            val zone = ZoneId.of("Europe/London") // the Hub's days are London days, whatever zone the phone is in
            val day = LocalDate.now(zone)
            // Health Connect's own reads: an IOException here is a read error ('error'), never 'net' (that is only the HTTP call below)
            val (steps, sleep) = try {
                val client = HealthConnectClient.getOrCreate(c)
                val steps = client.aggregate(AggregateRequest(setOf(StepsRecord.COUNT_TOTAL), TimeRangeFilter.between(day.atStartOfDay(zone).toInstant(), ZonedDateTime.now(zone).toInstant())))[StepsRecord.COUNT_TOTAL]
                val window = TimeRangeFilter.between(day.minusDays(1).atTime(12, 0).atZone(zone).toInstant(), day.atTime(14, 0).atZone(zone).toInstant())
                val sleep = client.readRecords(ReadRecordsRequest(SleepSessionRecord::class, window)).records.map { it.startTime to it.endTime }
                steps to sleep
            } catch (e: IOException) { throw IllegalStateException("health read failed", e) }
            val body = healthBody(true, day, steps, lastNight(sleep, day, zone))
            if (!sendTo(Server.pairing, p)) return // re-paired while reading: this post is for the old computer
            val code = http.newCall(Server.sign(Request.Builder().url("${p.url}/api/health").post(body.toRequestBody("application/json".toMediaType())).build(), p)).execute().use { r -> postRefused(r.code)?.let { android.util.Log.w("brixo", it) }; r.code }
            note(c, p, if (code in 200..299) "ok ${ZonedDateTime.now(zone).format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm"))}" else if (code == 401) "401" else "http $code")
        } catch (e: CancellationException) {
            throw e
        } catch (e: IOException) {
            note(c, p, "net")
            android.util.Log.w("brixo", "health post failed: ${e.javaClass.simpleName}")
        } catch (e: SecurityException) { // Health Connect refused the read: no permission (the background read is not allowed)
            note(c, p, if (fromWorker) "denied" else "error") // "denied" (the line that says updates come when the app opens) is only true of the background run
            android.util.Log.w("brixo", "health post failed: ${e.javaClass.simpleName}")
        } catch (e: Exception) {
            note(c, p, "error")
            android.util.Log.w("brixo", "health post failed: ${e.javaClass.simpleName}")
        }
    }
}

// Both read permissions and a paired brain: the only case a phone posts.
fun shouldPost(paired: Boolean, granted: Set<String>) = paired && granted.containsAll(HealthSync.PERMISSIONS)

// The worker runs with the app closed: Health Connect must offer the background read and the phone must have allowed it.
fun workerMayRead(granted: Set<String>, backgroundAvailable: Boolean) = backgroundAvailable && HealthSync.BACKGROUND in granted

// The Health screen's status line. last = the pref HealthSync.post wrote: "ok yyyy-MM-dd HH:mm" (older builds: "ok HH:mm"), "net", "401", "denied", or null.
fun healthStatus(granted: Set<String>, backgroundAvailable: Boolean, last: String?, today: LocalDate = LocalDate.now(ZoneId.of("Europe/London"))): String = when {
    !granted.containsAll(HealthSync.PERMISSIONS) -> "Allow Health below."
    last == "401" -> "Life Hub refused this phone. Pair again."
    last == "net" -> "Can't reach your Hub. Is Tailscale on?"
    last != null && last.startsWith("http ") -> "Life Hub answered with an error (${last.removePrefix("http ")}). Try again later."
    last == "error" -> "Couldn't read Health. Open Health and allow again."
    last == "denied" -> "Steps and sleep update when you open the app."
    !workerMayRead(granted, backgroundAvailable) -> "Steps and sleep update when you open the app."
    last == null -> "Not sent yet"
    last.startsWith("ok ") -> "Last sent ${sentAt(last.removePrefix("ok "), today)}"
    else -> "Can't reach your Hub. Is Tailscale on?"
}

// "2026-12-08 14:02" -> "today 14:02" on that day, else the date and time kept as written; the older "14:02" stays as it is.
private fun sentAt(v: String, today: LocalDate) = if (v.startsWith("$today ")) "today ${v.removePrefix("$today ")}" else v
