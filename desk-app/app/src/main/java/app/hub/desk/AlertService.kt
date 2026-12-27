package app.hub.desk

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import okhttp3.Call
import okhttp3.Callback
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.io.IOException
import java.security.SecureRandom

// Holds one socket to the Hub and rings the phone for each alert it sends. Log lines carry ids and states, never the text.
class AlertService : Service() {
    private val main = Handler(Looper.getMainLooper())
    private var socket: WebSocket? = null
    private var dialled: Pairing? = null
    private var openedAt: Long? = null
    private var lastFrame = 0L
    private var tries = 0
    private val waiting = HashMap<Int, JSONObject>() // alerts answered with `got`, not yet with `show`
    private var alertLock: PowerManager.WakeLock? = null
    private var player: ClipPlayer? = null // made at the first clip
    private val clipNotes = HashMap<Int, JSONObject>() // notifications that carry Stop while their clip waits or plays
    private val retry = Runnable { dial() }
    private val network = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(n: Network) = kick()
    }

    override fun onBind(i: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        channels(this)
        ClipPlayer.clean(this)
        alertLock = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "hubdesk:alert").apply { setReferenceCounted(false) }
        running = this
        getSystemService(ConnectivityManager::class.java).registerNetworkCallback(NetworkRequest.Builder().addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET).removeCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN).build(), network, main)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val act = intent?.action
        val clips = player
        // A Stop left behind by an app that was killed: nothing plays any more, so take the alert away.
        if (act == CLIP_STOP && intent.getIntExtra("id", -1) !in clipNotes) getSystemService(NotificationManager::class.java).cancel("alert", intent.getIntExtra("id", -1))
        if (clips != null && (act == CLIP_STOP || act == CLIP_SWIPED)) {
            val id = intent.getIntExtra("id", -1)
            if (act == CLIP_SWIPED) clipNotes.remove(id) // gone: do not post it again
            clips.cancel(id)
            return START_STICKY
        }
        val note = Notification.Builder(this, LINK).setSmallIcon(android.R.drawable.ic_popup_reminder).setContentTitle("Phone alerts are on").setOngoing(true).build()
        try {
            if (Build.VERSION.SDK_INT >= 34) startForeground(LINK_ID, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE) else startForeground(LINK_ID, note)
        } catch (e: Exception) { Log.e(TAG, "could not go to the foreground", e); release(); stopSelf(); return START_NOT_STICKY }
        if (!shouldRun(this)) { stop(this); return START_NOT_STICKY }
        kick()
        return START_STICKY
    }

    override fun onDestroy() {
        player?.stopAll() // first: its results need `connected` and the socket
        running = null
        connected = false
        main.removeCallbacksAndMessages(null)
        getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(network)
        socket?.cancel(); socket = null
        release()
        super.onDestroy()
    }

    // The watchdog, the network coming back or a screen opening: start the steps again, and dial if the socket is down or stale.
    fun kick() {
        if (pairingChanged()) { player?.stopAll(); lose() }
        if (!shouldRun(this)) return stop(this)
        tries = 0
        if (socket != null && !AlertRules.stale(lastFrame, SystemClock.elapsedRealtime())) { if (connected) release(); return }
        lose()
        hold(this)
        dial()
    }

    // The socket is to the Hub or the code before the last pairing. shouldRun() decides if alerts stay on.
    private fun pairingChanged() = socket != null && dialled?.let { !sameTrust(it, Server.alertHub) } == true

    private fun lose() {
        val old = socket ?: return
        socket = null; openedAt = null; connected = false
        waiting.clear()
        old.cancel()
    }

    private fun dial() {
        main.removeCallbacks(retry)
        if (socket != null) return
        val pairing = Server.alertHub ?: return stop(this)
        if (getSystemService(ConnectivityManager::class.java).activeNetwork == null) return release()
        if (dialled?.let { !sameTrust(it, pairing) } == true) player?.stopAll()
        val hub = pairing.url
        val req = Request.Builder().url("$hub/api/desk/alerts/socket?device=${device(this)}".replaceFirst("https", "wss")).header("Origin", hub).build()
        dialled = pairing
        lastFrame = SystemClock.elapsedRealtime()
        socket = http.newWebSocket(req, object : WebSocketListener() {
            // Callbacks of a socket given up on are dropped.
            private fun onMain(ws: WebSocket, fn: () -> Unit) { main.post { if (socket === ws) fn() } }
            override fun onOpen(webSocket: WebSocket, response: Response) = onMain(webSocket) {
                openedAt = SystemClock.elapsedRealtime(); lastFrame = SystemClock.elapsedRealtime(); connected = true
                hello(webSocket)
                release()
                Log.i(TAG, "connected")
            }
            override fun onMessage(webSocket: WebSocket, text: String) {
                alertLock?.acquire(10_000) // before the post: the phone can sleep between this thread and the main one
                main.post {
                    if (socket === webSocket) {
                        lastFrame = SystemClock.elapsedRealtime()
                        if (pairingChanged()) kick() else receive(webSocket, text)
                    }
                    releaseIfIdle()
                }
            }
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(1000, null) }
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = onMain(webSocket) { dropped(null) }
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = onMain(webSocket) { dropped(response?.code) }
        })
    }

    private fun hello(ws: WebSocket) {
        ws.send(JSONObject().put("t", "hello").put("exempt", exempt()).put("clips", ticked(this).isNotEmpty()).toString())
    }

    private fun dropped(code: Int?) {
        val pairing = dialled
        val opened = openedAt
        lose()
        Log.i(TAG, "socket lost, code $code")
        when (code) {
            409 -> { prefs(this).edit().putBoolean(ON, false).putBoolean(TAKEN, true).apply(); stop(this) }
            401 -> { pairing?.let { prefs(this).edit().putString(REFUSED, id(it)).apply() }; stop(this) }
            else -> {
                val now = SystemClock.elapsedRealtime()
                tries = AlertRules.triesAfter(tries, opened, now)
                if (opened != null) hold(this)
                val wait = AlertRules.nextDelayMs(tries++, now, deadline)
                if (wait == null) release() else main.postDelayed(retry, wait)
            }
        }
    }

    private fun receive(ws: WebSocket, text: String) {
        val m = runCatching { JSONObject(text) }.getOrNull() ?: return
        val id = m.optInt("id", -1)
        if (id < 0) return
        when (m.optString("t")) {
            "alert" -> {
                alertLock?.acquire(30_000)
                if (AlertRules.key(dialled?.url ?: return, id, m.optLong("at")) in seen()) ack(ws, id, m.optLong("at"), notifyOn())
                else { waiting[id] = m; ws.send(JSONObject().put("t", "got").put("id", id).toString()) }
            }
            "show" -> {
                val a = waiting.remove(id) ?: return
                val notify = notifyOn()
                if (notify) show(id, a)
                ack(ws, id, a.optLong("at"), notify)
                if (notify && a.optBoolean("clip")) play(id, a) // no notification = no Stop button, so no sound
            }
            "drop" -> waiting.remove(id)
        }
    }

    private fun show(id: Int, a: JSONObject) {
        val hub = dialled?.url ?: return
        val at = a.optLong("at")
        if (a.optBoolean("clip")) clipNotes[id] = a
        post(id, a, stop = a.optBoolean("clip"))
        // commit, not apply: the ack that follows must not outlive an id that was never saved.
        prefs(this).edit().putString(SEEN, AlertRules.remember(seen(), AlertRules.key(hub, id, at)).joinToString("\n"))
            .putString(SEEN_FOR, dialled?.let(::id)).putLong(LAST_AT, System.currentTimeMillis()).putLong(LAST_DELAY, System.currentTimeMillis() - at)
            .putBoolean(LAST_SCREEN, getSystemService(PowerManager::class.java).isInteractive).commit()
    }

    private fun post(id: Int, a: JSONObject, stop: Boolean) {
        val tap = Intent(this, MainActivity::class.java).setAction(AlertRules.OPEN).putExtra(AlertRules.PATH, if (a.isNull("path")) null else a.optString("path"))
        val message = a.optString("message")
        val note = Notification.Builder(this, ALERTS)
            .setSmallIcon(android.R.drawable.ic_popup_reminder)
            .setContentTitle(a.optString("title"))
            .setContentText(message)
            .setStyle(Notification.BigTextStyle().bigText(message))
            .setWhen(a.optLong("at")).setShowWhen(true)
            .setAutoCancel(!stop) // a tap must not take Stop away while the clip talks
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .setContentIntent(PendingIntent.getActivity(this, id, tap, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
            .setOnlyAlertOnce(a.optBoolean("clip")) // a clip's notification is posted again when it ends
        if (stop) {
            fun to(action: String, code: Int) = PendingIntent.getService(this, code, Intent(this, AlertService::class.java).setAction(action).putExtra("id", id),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            note.addAction(Notification.Action.Builder(null, "Stop", to(CLIP_STOP, id * 2)).build())
            note.setDeleteIntent(to(CLIP_SWIPED, id * 2 + 1))
        }
        getSystemService(NotificationManager::class.java).notify("alert", id, note.build()) // the tag: WakeService owns id 1
    }

    private fun play(id: Int, a: JSONObject) {
        val hub = dialled ?: return
        val clips = player ?: ClipPlayer(this, http, { ticked(this) }, ::clipDone).also { player = it }
        val req = Request.Builder().url("${hub.url}/api/desk/alerts/clip?id=$id&device=${device(this)}").header("Origin", hub.url).header("Sec-Fetch-Site", "same-origin").build()
        clips.add(ClipPlayer.Clip(id, a.optLong("at"), id(hub), req))
    }

    private fun clipDone(clip: ClipPlayer.Clip, result: String, why: String?) {
        Log.i(TAG, "alert ${clip.id} clip $result ${why.orEmpty()}")
        prefs(this).edit().putString(CLIP_RESULT, if (why == null) result else "$result:$why").putLong(CLIP_AT, System.currentTimeMillis()).putString(CLIP_ON, clip.headphone).apply()
        // Lost if the socket is down; an id from another Hub is never sent.
        if (connected && dialled?.let(::id) == clip.hub) socket?.send(JSONObject().put("t", "clip").put("id", clip.id).put("result", result).apply { why?.let { put("why", it) } }.toString())
        clipNotes.remove(clip.id)?.let { post(clip.id, it, stop = false) }
    }

    private fun ack(ws: WebSocket, id: Int, at: Long, notify: Boolean) {
        val power = getSystemService(PowerManager::class.java)
        val state = JSONObject().put("screenOn", power.isInteractive).put("doze", power.isDeviceIdleMode).put("exempt", exempt())
            .put("delayMs", System.currentTimeMillis() - at).put("notify", notify)
        ws.send(JSONObject().put("t", "ack").put("id", id).put("state", state).toString())
        Log.i(TAG, "alert $id acked, notify $notify")
        releaseIfIdle()
    }

    // Not while an alert still waits for its `show`.
    private fun releaseIfIdle() { if (waiting.isEmpty()) alertLock?.let { if (it.isHeld) it.release() } }

    private fun seen(): List<String> {
        val p = prefs(this)
        return if (p.getString(SEEN_FOR, null) != dialled?.let(::id)) emptyList() else p.getString(SEEN, "").orEmpty().split('\n').filter { it.isNotEmpty() }
    }

    private fun exempt() = getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(packageName)

    private fun notifyOn() = notifyOn(this)

    companion object {
        private const val TAG = "PhoneAlerts"
        private const val ALERTS = "alerts"
        private const val LINK = "alert-link"
        private const val LINK_ID = Int.MAX_VALUE
        private const val WATCH_MS = 10 * 60_000L
        private const val CLIP_STOP = "app.hub.desk.CLIP_STOP"
        private const val CLIP_SWIPED = "app.hub.desk.CLIP_SWIPED"

        // Keys of the "alerts" prefs.
        const val ON = "on"
        private const val ON_FOR = "onFor" // the Hub they were switched on for: a new code from the same Hub keeps them on
        const val TAKEN = "taken"          // switched off because another phone claimed the alerts
        private const val REFUSED = "refused" // the pairing the Hub answered 401
        private const val DEVICE = "device"
        private const val SEEN = "seen"
        private const val SEEN_FOR = "seenFor"
        const val RELEASE_PENDING = "releasePending" // switched off while the Hub was out of reach
        const val LAST_AT = "lastAt"
        const val LAST_DELAY = "lastDelayMs"
        const val LAST_SCREEN = "lastScreenOn"
        const val TEST_DUE = "testDue"      // when the asked-for test is to arrive
        const val TEST_LATER = "testLater"  // it is the 5 minute one
        private const val TICKED = "headphones" // keys of the ticked headphones
        const val CLIP_RESULT = "clipResult"    // how the last clip ended, when, and in which headphones
        const val CLIP_AT = "clipAt"
        const val CLIP_ON = "clipOn"

        @Volatile var connected = false; private set
        private var running: AlertService? = null
        private var lock: PowerManager.WakeLock? = null
        private var deadline = 0L

        private val http by lazy { OkHttpClient.Builder().addInterceptor(Server.bearer).readTimeout(0, java.util.concurrent.TimeUnit.MILLISECONDS)
            .callTimeout(20, java.util.concurrent.TimeUnit.SECONDS).build() } // ends when the socket opens: only a dial that hangs is cut

        fun prefs(c: Context): SharedPreferences = c.getSharedPreferences("alerts", Context.MODE_PRIVATE)
        private fun id(p: Pairing) = "${p.origin}#${p.token.hashCode()}"
        fun refused(c: Context) = Server.alertHub?.let { prefs(c).getString(REFUSED, null) == id(it) } == true

        // This phone's own random id, made once.
        fun device(c: Context): String = prefs(c).getString(DEVICE, null)
            ?: ByteArray(16).also { SecureRandom().nextBytes(it) }.joinToString("") { "%02x".format(it) }.also { prefs(c).edit().putString(DEVICE, it).apply() }

        private fun shouldRun(c: Context): Boolean {
            forgetOldPairing(c)
            return AlertRules.mayRun(Server.alertHub?.origin, prefs(c).getBoolean(ON, false), prefs(c).getString(ON_FOR, null)) && !refused(c)
        }

        // Paired with another Hub while the socket was down: "on" and "another phone has them" were about the other Hub.
        private fun forgetOldPairing(c: Context) {
            val now = Server.alertHub?.origin ?: return
            if (prefs(c).getString(ON_FOR, now) != now) prefs(c).edit().remove(ON).remove(TAKEN).remove(ON_FOR).apply()
        }

        fun ticked(c: Context): Set<String> = prefs(c).getStringSet(TICKED, null).orEmpty().toSet()

        // The Hub hears of it at once when the socket is open, else at the next hello.
        fun tick(c: Context, key: String, on: Boolean) {
            prefs(c).edit().putStringSet(TICKED, if (on) ticked(c) + key else ticked(c) - key).apply()
            running?.let { s -> if (connected) s.socket?.let(s::hello) }
        }

        fun notifyOn(c: Context): Boolean {
            val n = c.getSystemService(NotificationManager::class.java)
            return n.areNotificationsEnabled() && n.getNotificationChannel(ALERTS)?.importance != NotificationManager.IMPORTANCE_NONE
        }

        // POST /api/desk/alerts/<what> with this phone's id. done runs on the main thread, true on a 2xx.
        fun call(c: Context, what: String, body: JSONObject = JSONObject(), pairing: Pairing? = Server.alertHub, done: (Boolean) -> Unit = {}) =
            ask(c, what, body, pairing = pairing) { code, _ -> done(code in 200..299) }

        // The same, with the status (0 = not reached) and the Hub's error text.
        fun ask(c: Context, what: String, body: JSONObject, seconds: Long = 10, pairing: Pairing? = Server.alertHub, done: (Int, String) -> Unit) {
            val hub = pairing?.url ?: return done(0, "")
            val req = Request.Builder().url("$hub/api/desk/alerts/$what").header("Origin", hub).header("Sec-Fetch-Site", "same-origin")
                .post(body.put("device", device(c)).toString().toRequestBody("application/json".toMediaType())).build()
            val main = Handler(Looper.getMainLooper())
            http.newBuilder().callTimeout(seconds, java.util.concurrent.TimeUnit.SECONDS).build().newCall(req).enqueue(object : Callback {
                override fun onFailure(call: Call, e: IOException) { main.post { done(0, "") } }
                override fun onResponse(call: Call, response: Response) {
                    val code = response.code
                    val error = response.use { r -> runCatching { JSONObject(r.body!!.string()).optString("error") }.getOrDefault("") }
                    main.post { done(code, error) }
                }
            })
        }

        // Tried on Turn off and again on each app open, until the Hub has heard it.
        fun releaseIfPending(c: Context) {
            val app = c.applicationContext
            if (prefs(app).getBoolean(RELEASE_PENDING, false)) call(app, "release") { ok -> if (ok) prefs(app).edit().putBoolean(RELEASE_PENDING, false).apply() }
        }

        // The pairing check just passed: an earlier 401 no longer counts, also when the code is the same one.
        fun paired(c: Context) = prefs(c).edit().remove(REFUSED).apply()

        fun claimed(c: Context, pairing: Pairing) {
            prefs(c).edit().putBoolean(ON, true).putString(ON_FOR, pairing.origin).putBoolean(TAKEN, false).putBoolean(RELEASE_PENDING, false).remove(REFUSED).apply()
            start(c)
        }

        fun turnOff(c: Context) {
            running?.player?.stopAll() // while the socket is still open
            prefs(c).edit().putBoolean(ON, false).putBoolean(TAKEN, false).putBoolean(RELEASE_PENDING, true).apply()
            stop(c)
            releaseIfPending(c)
        }

        fun channels(c: Context) {
            val n = c.getSystemService(NotificationManager::class.java)
            n.createNotificationChannel(NotificationChannel(ALERTS, "Alerts", NotificationManager.IMPORTANCE_HIGH))
            n.createNotificationChannel(NotificationChannel(LINK, "Alert connection", NotificationManager.IMPORTANCE_MIN))
        }

        // Safe to call on every start: does nothing unless paired and switched on.
        fun start(c: Context) {
            if (!shouldRun(c)) return
            watch(c)
            try { c.startForegroundService(Intent(c, AlertService::class.java)) } catch (e: IllegalStateException) { Log.e(TAG, "could not start", e); release() } // ForegroundServiceStartNotAllowedException
        }

        fun stop(c: Context) {
            c.getSystemService(AlarmManager::class.java).cancel(watchIntent(c))
            c.stopService(Intent(c, AlertService::class.java))
            release()
        }

        private fun watchIntent(c: Context) = PendingIntent.getBroadcast(c, 0, Intent(c, AlertWatchdog::class.java), PendingIntent.FLAG_IMMUTABLE)

        private fun watch(c: Context) = c.getSystemService(AlarmManager::class.java)
            .setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + WATCH_MS, watchIntent(c))

        // Awake while reconnecting, for 3 minutes at most.
        private fun hold(c: Context) {
            val l = lock ?: c.applicationContext.getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "hubdesk:alert-link").apply { setReferenceCounted(false) }.also { lock = it }
            l.acquire(AlertRules.LOCK_MS)
            deadline = SystemClock.elapsedRealtime() + AlertRules.LOCK_MS
        }

        private fun release() { lock?.let { if (it.isHeld) it.release() } }

        fun fired(c: Context) {
            if (!shouldRun(c)) return stop(c)
            hold(c) // before the receiver returns
            val service = running
            if (service != null) { watch(c); service.kick() } else start(c)
        }
    }
}

class AlertWatchdog : BroadcastReceiver() {
    override fun onReceive(c: Context, intent: Intent) = AlertService.fired(c)
}
