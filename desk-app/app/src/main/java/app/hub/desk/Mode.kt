package app.hub.desk

import android.content.Context
import android.content.Intent

// Docked: the phone is the robot's face (camera, screen on). In the hand: the Life Hub pages. Copied from Brixo (Pairing.kt:59,121).
// persisted: the mode the app was last in; a recreate with no saved state keeps it. A fresh install or update has none: the face.
fun startDocked(saved: Boolean?, fromLauncher: Boolean, persisted: Boolean = true): Boolean = if (fromLauncher) false else saved ?: persisted

// An icon tap (not recents, not boot) opens the hand. Brixo's launcher rule (MainActivity.kt:251).
fun launcherTap(action: String?, categories: Set<String>?, flags: Int) =
    action == Intent.ACTION_MAIN && categories?.contains(Intent.CATEGORY_LAUNCHER) == true && flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0

// A link leaves for another app only from the hand, and only for a page outside Hub (the http(s) check is the caller's).
fun opensOutside(url: String, hub: String, docked: Boolean): Boolean {
    if (docked) return false
    val u = url.lowercase()
    if (u.startsWith("mailto:") || u.startsWith("tel:")) return true
    return (u.startsWith("http://") || u.startsWith("https://")) && url != hub && !url.startsWith("$hub/")
}

// A page load counts for the dock change only when it is a Hub page that mode shows (an asset error page is not).
fun isTarget(url: String, docked: Boolean, hub: String): Boolean = try {
    val u = java.net.URI(url); val h = java.net.URI(hub)
    u.scheme == h.scheme && u.host.equals(h.host, ignoreCase = true) && port(u) == port(h) && ((u.rawQuery ?: "").split("&").contains("desk=1") == docked)
} catch (e: Exception) { false }
private fun port(u: java.net.URI) = if (u.port != -1) u.port else if (u.scheme == "https") 443 else 80 // :443 written out is the same origin

// The no-mic page replaces the face only when docked; in the hand Life Hub stays.
fun showsNoMic(docked: Boolean, micOk: Boolean) = docked && !micOk

// Sleep and dim apply to the face only; the hand keeps the phone's own brightness (-1 = no override). Asleep wins over dimmed.
fun brightnessFor(docked: Boolean, asleep: Boolean, dimmed: Boolean, sleepLevel: Float = 0.01f, dimLevel: Float = 0.03f): Float =
    if (!docked) -1f else if (asleep) sleepLevel else if (dimmed) dimLevel else -1f

// No camera frames: in the hand, or docked with the camera refused.
fun frameless(docked: Boolean, cameraAllowed: Boolean) = !docked || !cameraAllowed

enum class BackRoute { DESK_BACK, PAGE_BACK, TASK_BACK }

// Docked: the face's own back (unchanged). In the hand: one page back in Life Hub, then the app goes to the background.
fun backRoute(docked: Boolean, canGoBack: Boolean) = if (docked) BackRoute.DESK_BACK else if (canGoBack) BackRoute.PAGE_BACK else BackRoute.TASK_BACK

// One rule for every way a voice talk can open: docked, the mic test not holding the mic, the service not shutting down.
fun talkAllowed(docked: Boolean, testing: Boolean, stopping: Boolean) = docked && !testing && !stopping
// A call from Engineer opens a talk by itself: never over a talk, a ringing timer or a mute.
fun callAllowed(talkOk: Boolean, idle: Boolean, muted: Boolean, ringing: Boolean) = talkOk && idle && !muted && !ringing

object Mode {
    private const val PREFS = "mode"
    private const val DOCKED = "docked"
    @Volatile var docked = true
        private set
    @Volatile private var loaded = false // load/set/ensure has run in this process: docked is the real mode

    fun load(c: Context, saved: Boolean?, fromLauncher: Boolean) {
        loaded = true
        val d = startDocked(saved, fromLauncher, persisted = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(DOCKED, true))
        if (fromLauncher) set(c, d) else docked = d // an icon tap is a real undock: the next cold start must stay in the hand
    }
    // A new install only: an update from a build without this pref is a docked robot, so its icon tap still asks for the PIN.
    fun fresh(c: Context) = !c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).contains(DOCKED) &&
        c.packageManager.getPackageInfo(c.packageName, 0).let { neverUpdated(it.firstInstallTime, it.lastUpdateTime) }
    // WakeService can start before MainActivity (reboot, mic test, teach): take the saved mode once, never over a later load/set.
    fun ensure(c: Context) = ensureFrom(c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(DOCKED, true))
    fun ensureFrom(persisted: Boolean) { if (!loaded) { docked = persisted; loaded = true } }
    @androidx.annotation.VisibleForTesting fun reset() { loaded = false; docked = true }
    fun set(c: Context, on: Boolean) { loaded = true; docked = on; c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(DOCKED, on).apply() }
}

// A file another app hands back from the picker: only a content:// URI from someone else's provider (never file://, never our own files).
fun pickable(scheme: String?, authority: String?, pkg: String) = scheme == "content" && authority != null && !authority.startsWith(pkg)

// Undocking (face → Life Hub) needs the phone's PIN when the phone has one and it was not just given.
fun needsUnlock(on: Boolean, unlocked: Boolean, secure: Boolean) = !on && !unlocked && secure

fun neverUpdated(firstInstall: Long, lastUpdate: Long) = firstInstall == lastUpdate
// The face is one page: any HTTP error means the Hub is down. In the hand only a server error does; a 404 stays on Life Hub's own page.
fun offlineOnHttp(docked: Boolean, status: Int) = docked || status >= 500
