package app.hub.desk

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.AudioRouting
import android.media.MediaPlayer
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import okhttp3.Call
import okhttp3.Callback
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import java.io.File
import java.io.IOException
import java.util.concurrent.TimeUnit

// Plays the spoken alerts one at a time, only in a ticked headphone (ClipRoute). Main thread only.
// Every clip given to add() comes back to `done` exactly once.
class ClipPlayer(private val context: Context, http: OkHttpClient, private val ticked: () -> Set<String>,
                 private val done: (Clip, String, String?) -> Unit) {
    // at: when the Hub made the alert. hub: the pairing it came from.
    class Clip(val id: Int, val at: Long, val hub: String, val request: Request) { var headphone = "" }

    private val client = http.newBuilder().callTimeout(10, TimeUnit.SECONDS).readTimeout(10, TimeUnit.SECONDS).build()
    private val main = Handler(Looper.getMainLooper())
    private val audio = context.getSystemService(AudioManager::class.java)
    private val lock = context.getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "hubdesk:clip").apply { setReferenceCounted(false) }
    private val speech = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
    private val queue = ArrayList<Clip>() // the first one is downloading or playing
    private var call: Call? = null
    private var player: MediaPlayer? = null
    private var focus: AudioFocusRequest? = null
    private var file: File? = null
    private var route = ClipRoute("")
    private var heard = false
    private var started = false // start() was reached: a later error is not a decode error
    private var noisy: BroadcastReceiver? = null

    fun add(clip: Clip) {
        when {
            !AlertRules.mayPlay(clip.at, System.currentTimeMillis()) -> done(clip, "late", null)
            queue.size >= MAX -> done(clip, "busy", null)
            else -> { queue.add(clip); if (queue.size == 1) next() }
        }
    }

    // Stop or a swipe on its notification.
    fun cancel(id: Int) {
        val clip = queue.firstOrNull { it.id == id } ?: return
        if (clip === queue[0]) return finish(clip, "stopped")
        queue.remove(clip)
        done(clip, "stopped", null)
    }

    fun stopAll() {
        val rest = queue.drop(1)
        rest.forEach(queue::remove)
        queue.firstOrNull()?.let { finish(it, "stopped") }
        rest.forEach { done(it, "stopped", null) }
    }

    private fun current(clip: Clip) = queue.firstOrNull() === clip

    private fun next() {
        val clip = queue.firstOrNull() ?: return
        if (!AlertRules.mayPlay(clip.at, System.currentTimeMillis())) return finish(clip, "late")
        if (audio.mode != AudioManager.MODE_NORMAL) return finish(clip, "busy") // a call, or a talk with Brixo
        if (find() == null) return finish(clip, "no-headphones")
        lock.acquire(3 * 60_000L)
        download(clip)
    }

    // The ticked headphone to use now.
    private fun find(): Pair<Headphone, AudioDeviceInfo>? {
        val all = connected(audio).mapNotNull { d -> headphone(d)?.let { it to d } }
        val pick = AlertRules.pick(all.map { it.first }, ticked()) ?: return null
        return all.first { it.first === pick }
    }

    private fun download(clip: Clip) {
        val to = File(context.cacheDir, "$PREFIX${clip.id}-${System.nanoTime()}.ogg")
        call = client.newCall(clip.request).also {
            it.enqueue(object : Callback {
                override fun onFailure(call: Call, e: IOException) { main.post { if (current(clip)) finish(clip, "failed", "download") } }
                override fun onResponse(call: Call, response: Response) {
                    val ok = runCatching {
                        response.use { r ->
                            val body = r.body!!.source()
                            if (!r.isSuccessful || body.request(MAX_BYTES + 1)) false else { to.writeBytes(body.readByteArray()); true }
                        }
                    }.getOrDefault(false)
                    main.post {
                        if (!current(clip)) to.delete()
                        else { file = to; if (ok) play(clip, to) else finish(clip, "failed", "download") }
                    }
                }
            })
        }
    }

    private fun play(clip: Clip, from: File) {
        val (headphone, device) = find() ?: return finish(clip, "no-headphones")
        clip.headphone = headphone.key.substringAfter('|')
        val ask = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK).setAudioAttributes(speech)
            .setOnAudioFocusChangeListener({ change ->
                if (current(clip) && (change == AudioManager.AUDIOFOCUS_LOSS || change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT)) finish(clip, "stopped")
            }, main).build()
        if (audio.mode != AudioManager.MODE_NORMAL || audio.requestAudioFocus(ask) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) return finish(clip, "busy")
        focus = ask
        route = ClipRoute(headphone.key); heard = false; started = false
        noisy = object : BroadcastReceiver() {
            override fun onReceive(c: Context, i: Intent) { if (current(clip)) act(clip, ClipRoute.Event.NOISY) }
        }.also { context.registerReceiver(it, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY), Context.RECEIVER_NOT_EXPORTED) }
        main.postAtTime({ finish(clip, "stopped") }, clip, after(2 * 60_000L))
        val mp = MediaPlayer()
        player = mp
        try {
            mp.setAudioAttributes(speech)
            mp.setWakeMode(context, PowerManager.PARTIAL_WAKE_LOCK)
            mp.setDataSource(from.path)
            mp.setVolume(0f, 0f) // silent before it has a device
            if (!mp.setPreferredDevice(device)) return finish(clip, "failed", "prefer")
            mp.setOnErrorListener { _, _, _ -> if (current(clip)) finish(clip, "failed", if (started) "start" else "decode"); true }
            mp.setOnCompletionListener { if (current(clip)) { if (heard) finish(clip, "played") else finish(clip, "failed", "route") } }
            mp.setOnPreparedListener { if (current(clip)) start(clip, mp) }
            mp.prepareAsync()
        } catch (e: Exception) { Log.e(TAG, "could not load clip ${clip.id}", e); finish(clip, "failed", "decode") }
    }

    private fun start(clip: Clip, mp: MediaPlayer) {
        try {
            mp.start()
            started = true
            mp.addOnRoutingChangedListener(AudioRouting.OnRoutingChangedListener { if (current(clip)) look(clip) }, main)
        } catch (e: Exception) { Log.e(TAG, "could not start clip ${clip.id}", e); return finish(clip, "failed", "start") }
        main.postAtTime({ act(clip, ClipRoute.Event.TIMEOUT) }, clip, after(1500))
        watch(clip)
    }

    // The listener is not sure to fire for the first route, so look as well.
    private fun watch(clip: Clip) {
        if (audio.mode != AudioManager.MODE_NORMAL) return finish(clip, "busy") // a talk with Brixo takes no audio focus
        if (!route.ticked(ticked())) return finish(clip, "stopped")
        look(clip)
        if (current(clip)) main.postAtTime({ watch(clip) }, clip, after(100))
    }

    private fun look(clip: Clip) {
        val mp = player ?: return
        val device = mp.routedDevice
        if (device == null && heard && !mp.isPlaying) return // it has ended: no device is not another device
        obey(clip, mp, route.routed(device?.let(::headphone)?.key))
    }

    private fun act(clip: Clip, event: ClipRoute.Event) {
        val mp = player ?: return
        obey(clip, mp, route.step(event))
    }

    private fun obey(clip: Clip, mp: MediaPlayer, action: ClipRoute.Action) {
        when (action) {
            ClipRoute.Action.WAIT -> {}
            ClipRoute.Action.UNMUTE -> { heard = true; mp.seekTo(0); mp.setVolume(1f, 1f) }
            ClipRoute.Action.FAIL -> finish(clip, "failed", "route")
            ClipRoute.Action.STOP -> finish(clip, "stopped")
        }
    }

    private fun after(ms: Long) = SystemClock.uptimeMillis() + ms

    // Only for the first clip in the queue.
    private fun finish(clip: Clip, result: String, why: String? = null) {
        if (!current(clip)) return
        player?.let { runCatching { it.setVolume(0f, 0f) }; runCatching { it.stop() }; it.release() } // silent first
        player = null
        queue.removeAt(0)
        main.removeCallbacksAndMessages(clip)
        call?.cancel(); call = null
        focus?.let(audio::abandonAudioFocusRequest); focus = null
        noisy?.let(context::unregisterReceiver); noisy = null
        file?.delete(); file = null
        if (lock.isHeld) lock.release()
        done(clip, result, why)
        next()
    }

    companion object {
        private const val TAG = "PhoneAlerts"
        private const val PREFIX = "clip-"
        private const val MAX = 3
        private const val MAX_BYTES = 2L * 1024 * 1024

        fun connected(audio: AudioManager): List<AudioDeviceInfo> = audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS).toList()

        fun headphone(d: AudioDeviceInfo): Headphone? = AlertRules.headphoneKey(d.type, d.productName, Build.MODEL)?.let { Headphone(d.type, it, d.id) }

        // Files a killed app left behind.
        fun clean(context: Context) { context.cacheDir.listFiles { f -> f.name.startsWith(PREFIX) }?.forEach { it.delete() } }
    }
}
