package app.hub.desk

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.media.PlaybackParams
import android.os.Handler
import android.os.Looper
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString
import org.json.JSONObject
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import kotlin.math.min
import kotlin.math.sqrt
import kotlin.random.Random

// How long before a letter's sound its mouth shape shows. shortcut: a guess on top of the phone's unmeasured output delay; tune it from a 240 fps video with sound.
const val VISEME_LEAD_MS = 60
private const val MBP_HOLD_MS = 60 // closed lips stay at least this long, so a poll never steps over them

// Her mouth shapes, each due at a sample of her audio. next() is the shape to show now, or null for no change.
class VisemeQueue {
    private val q = ArrayDeque<Pair<Long, String>>()
    private var shown = ""
    private var mbpUntil = 0L
    fun add(sample: Long, shape: String) { q.addLast(sample to shape) }
    fun clear() { q.clear(); shown = ""; mbpUntil = 0L }
    fun next(played: Long, nowMs: Long): String? {
        if (nowMs < mbpUntil) return null
        val due = played + VISEME_LEAD_MS * 24L
        var s: String? = null
        while (q.isNotEmpty() && q.first().first <= due) {
            s = q.removeFirst().second
            if (s == "mbp") { mbpUntil = nowMs + MBP_HOLD_MS; break } // later shapes wait for the next poll
        }
        if (s == null || s == shown) return null
        shown = s
        return s
    }
}

// What the session's socket side needs from the app (WakeService).
interface DeskHost {
    fun state(app: String)        // a new face state; read muted, heard and ask from the session
    fun level(v: Float)           // sound level 0-1, about 12 times a second
    fun detector(on: Boolean)
    fun wakeWatch(on: Boolean)    // listen for the wake word over his own voice, or stop
    fun chime()
    fun beep()                    // quiet mode: the answer is on the screen
    fun quiet(on: Boolean)        // keep quiet mode for the next start
    fun game(name: String)        // start a game by name on the camera and the face
    fun face(event: String, json: String) // a page event for the face, detail = json
    fun mouth(b: FloatArray)      // her voice as [low, mid, high] 0-1, with each level
    fun timer(seconds: Int)       // start the countdown; 0 cancels
    fun callMode(on: Boolean)     // phone call audio mode while a talk session is open (echo cancelling)
    fun ringOpen(): Boolean       // a timer-alarm session is being opened (it keeps the phone mic)
    fun silenceRing()             // stop a timer alarm that is sounding, plain or cook
    fun audioReport(): String     // a 'devices' JSON message: mode, output, echo canceller, active mics
    fun savedSetup(): MicSetup?   // the mic setup the live talk mic uses (null = default)
    fun speaker(): android.media.AudioDeviceInfo? // where his voice plays: the phone loudspeaker while a Bluetooth mic's call link is asked for or in use, else a paired BT speaker, else the phone's own loudspeaker
}

// The talk socket to Hub and her voice, as hub/web/src/talk/talkClient.ts does it in the browser:
// mic up as 16 kHz 16-bit mono in 1280-sample (80 ms) binary messages, silence of the same length while Hub is not
// listening, her voice down as 24 kHz 16-bit mono binary messages; firstSound, heard and (through the session) drained go back.
// Everything except onMicFrame and the audio writer runs on the main thread.
class TalkSocket(private val host: DeskHost) : SessionIo {
    lateinit var session: DeskSession

    private val main = Handler(Looper.getMainLooper())
    private val http = OkHttpClient.Builder().addInterceptor(Server.bearer).connectTimeout(3, TimeUnit.SECONDS).readTimeout(0, TimeUnit.MILLISECONDS).build()
    private var ws: WebSocket? = null
    @Volatile private var live: WebSocket? = null   // set once open: the audio thread sends on it
    @Volatile private var micOpen = false           // Hub is listening to him: real audio, not silence (also while she speaks, so he can cut her off)
    @Volatile private var hearing = false           // the face shows his mic level only while listening; while speaking it shows her voice
    private val early = ArrayList<ByteString>()     // his audio from the wake until the socket opens
    private var callOn = false // call mode (echo cancelling) is switched on late: see callNow
    @Volatile private var carrying = false          // the wake word fired: keep his audio before the face says "listening" (run-on: "hey Jarvis what's...")
    private val player = Player()
    private val timer = Runnable { session.onTimer() }
    @Volatile private var mouthOpen = false         // mouth bands were sent since the last zero

    // Her audio, counted in samples as talkClient.ts does: a turn's mark is how much was queued before its first clause.
    private var enqueued = 0L
    private val marks = HashMap<Int, Long>()
    private val ended = HashSet<Int>()
    private var doneTurn: Int? = null
    private var firstFor: Int? = null
    private var lookTurn: Int? = null // "what's this?": a photo is owed for this turn once her line has played
    private var clauseBase = 0L       // samples queued before the clause now arriving: its mouth shapes count from here
    private val visemes = VisemeQueue()
    private val voiceCut = VoiceCut() // a wave cut her voice here: audio still on its way for that turn is dropped
    private val ownName = OwnName()   // where each clause of his voice starts, and whether it says his name
    private val poll = object : Runnable {
        override fun run() {
            val played = player.played()
            val t = marks.keys.maxOrNull()
            if (t != null && t != firstFor && played > marks.getValue(t) && t !in ended) { firstFor = t; send("""{"type":"firstSound","turn":$t}"""); checkVoiceRoute(t) }
            val d = doneTurn
            if (d != null && played >= enqueued) { doneTurn = null; voiceEnd(d); session.onPlaybackDrained(d) } // everything she was sent has played
            val look = lookTurn
            if (look != null && snapDue(look, played, enqueued)) { lookTurn = null; snap(look) } // "...3, 2, 1" has been heard: now
            visemes.next(played, android.os.SystemClock.uptimeMillis())?.let { host.face("desk-viseme", "\"$it\"") }
            if (ws != null) main.postDelayed(this, 40)
        }
    }

    // ---- SessionIo ----

    override fun open() {
        val kept = synchronized(early) { if (carrying) ArrayList(early) else null } // his words since the wake: close() below must not drop them (review P1)
        close()
        if (kept != null) synchronized(early) { early.addAll(kept); carrying = true }
        val hub = hubOrNull ?: return // the pairing was cleared while this was queued
        val req = Request.Builder().url("$hub/api/voice/talk".replaceFirst("https", "wss")).header("Origin", hub).build() // Hub refuses a talk socket without a same-host Origin
        val ring = host.ringOpen() // read now: WakeService clears it when onRing() returns (review P2)
        ws = http.newWebSocket(req, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) = onMain(webSocket) {
                synchronized(early) { for (b in early) webSocket.send(b); early.clear(); live = webSocket }
                // her track is made in callNow, not here: starting it beside the open wake mic may reroute the mic (1-2 s of zeros on the Fold, 11-22)
                webSocket.send(host.audioReport())
                main.post(poll)
                session.onSocketOpen()
            }
            override fun onMessage(webSocket: WebSocket, text: String) = onMain(webSocket) { handle(JSONObject(text)) }
            override fun onMessage(webSocket: WebSocket, bytes: ByteString) = onMain(webSocket) { callNow(); if (!voiceCut.dropping) { enqueued += bytes.size / 2; player.add(bytes.toByteArray()) } }
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(1000, null) }
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = onMain(webSocket) { session.onSocketFailed() }
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = onMain(webSocket) { session.onSocketFailed() }
        })
        if (ring) callNow() // an alarm talk: call mode now, while the phone mic is still kept (no Bluetooth swap)
    }

    // A callback from a socket that has been replaced or closed is dropped.
    private fun onMain(from: WebSocket, fn: () -> Unit) { main.post { if (from === ws) try { fn() } catch (e: Exception) { android.util.Log.e(TAG, "talk message failed", e) } } }

    override fun send(json: String) { live?.send(json) }

    override fun close() {
        synchronized(early) { early.clear() }
        carrying = false
        val w = ws ?: return
        ws = null; live = null
        w.close(1000, null)
        main.removeCallbacks(poll)
        player.stop()
        if (callOn) { callOn = false; host.callMode(false) }
        enqueued = 0; marks.clear(); ended.clear(); doneTurn = null; firstFor = null; lookTurn = null; clauseBase = 0; visemes.clear(); voiceCut.clear(); ownName.clear()
    }

    override fun setState(s: String) {
        hearing = s == "listening"
        micOpen = hearing || s == "speaking"
        if (s != "listening" && s != "speaking") host.level(0f)
        if (s != "speaking" && mouthOpen) { mouthOpen = false; host.mouth(floatArrayOf(0f, 0f, 0f)) } // once: the mouth closes
        host.state(s)
    }

    override fun detector(on: Boolean) = host.detector(on)
    override fun silenceRing() = host.silenceRing()
    override fun wakeWatch(on: Boolean) = host.wakeWatch(on)
    override fun sayingName(): Boolean = ownName.playing(player.played(), enqueued)
    override fun chime() = host.chime()
    override fun listen() { hearing = true; micOpen = true }
    override fun beep() = host.beep()
    override fun quiet(on: Boolean) = host.quiet(on)
    override fun face(event: String, json: String) = host.face(event, json)
    override fun timer(seconds: Int) = host.timer(seconds)
    override fun game(name: String) = host.game(name)
    override fun look(turn: Int) { lookTurn = turn }

    // Where his voice really goes, logged at Hub as a 'devices' row after the first sound of each turn. It is moved when it is not where the host wants it:
    // a USB receiver took it (MicSetups.forceSpeaker), or a Bluetooth mic's call link came or went since the track was made (host.speaker() changed).
    // speakerAsked = the move was requested, not confirmed: this turn's voiceEnd row shows where he really ended.
    private fun checkVoiceRoute(turn: Int) {
        val out = player.routed()
        val kind = extKind(out)
        val want = host.speaker()
        val move = want != null && (MicSetups.forceSpeaker(kind) || (out != null && out.type != want.type))
        if (move && want != null) player.toSpeaker(want)
        send("""{"type":"devices","voiceOut":${out?.type ?: -1},"voiceKind":"${kind ?: ""}","speakerAsked":$move,"voiceWant":${want?.type ?: -1},"turn":$turn}""")
    }

    // Where his voice really was when the turn's sound ended (played out, or cut): a 'devices' row beside the voiceOut row from its first sound.
    private fun voiceEnd(turn: Int) { send("""{"type":"devices","voiceOutEnd":${player.routed()?.type ?: -1},"turn":$turn}""") }

    // He waved her quiet. Her sound stops on the phone now, with no round trip; what he had heard of the turn is measured first.
    // null: nothing of hers is queued or playing (no turn yet, or this turn was already cut).
    override fun cutVoice(): Cut? {
        val turn = marks.keys.maxOrNull() ?: return null
        if (turn in ended) return null
        val seconds = maxOf(0L, player.played() - marks.getValue(turn)) / PLAY_RATE.toDouble()
        voiceEnd(turn)
        player.flush()
        voiceCut.cut(turn); ended += turn
        enqueued = 0; marks.clear(); doneTurn = null; lookTurn = null; clauseBase = 0; visemes.clear(); ownName.clear()
        if (mouthOpen) { mouthOpen = false; host.mouth(floatArrayOf(0f, 0f, 0f)) }
        host.level(0f)
        return Cut(turn, seconds)
    }

    // One photo from the front camera to Hub. No face page, no permission or a camera error: Hub is told there is no picture, so it never waits in vain.
    private fun snap(turn: Int) {
        val camera = Desk.camera ?: return send("""{"type":"photo","turn":$turn}""")
        camera { jpeg, denied ->
            main.post {
                send(when {
                    denied -> """{"type":"photo","turn":$turn,"denied":true}"""
                    jpeg == null -> """{"type":"photo","turn":$turn}"""
                    else -> """{"type":"photo","turn":$turn,"jpegBase64":"${android.util.Base64.encodeToString(jpeg, android.util.Base64.NO_WRAP)}"}"""
                })
            }
        }
    }
    override fun startTimer(ms: Long) { main.removeCallbacks(timer); main.postDelayed(timer, ms) }

    // ---- Hub's messages (the audio side; the session gets every message after) ----

    // Robin 11-22: switching to call mode reopens the mic and Android silences it for 0.5-2.8 s (lostMs 989/2757/1103 on build 1658df9), eating his first words.
    // So the talk opens on the wake mic and switches once he has finished speaking (Hub says thinking) or her first voice comes, before her track plays.
    private fun callNow() {
        if (callOn || ws == null) return
        callOn = true
        host.callMode(true)
        player.start() // her track again, now on the call path
        send(host.audioReport()) // the opening report was taken before the switch (review P3)
    }

    private fun handle(d: JSONObject) {
        val turn = d.optInt("turn", -1)
        if (d.optString("type") == "clause" || (d.optString("type") == "state" && d.optString("state").let { it == "thinking" || it == "speaking" })) callNow()
        when (d.optString("type")) {
            "clause" -> { voiceCut.onClause(turn); if (turn !in marks) { marks[turn] = enqueued; visemes.clear() }; clauseBase = enqueued; if (!voiceCut.dropping) ownName.onClause(enqueued, d.optString("text")) }
            "visemes" -> if (!voiceCut.dropping) d.optJSONArray("list")?.let { list -> // [ms from the clause start, shape]; 24 samples a ms
                for (i in 0 until list.length()) {
                    val v = list.optJSONArray(i) ?: continue
                    val shape = v.optString(1)
                    if (SHAPE.matches(shape)) visemes.add(clauseBase + v.optLong(0) * 24, shape)
                }
            }
            "flush" -> { // she was cut off: tell Hub how many seconds of this turn were really played
                voiceCut.onFlush(turn)
                val seconds = maxOf(0L, player.played() - (marks[turn] ?: enqueued)) / PLAY_RATE.toDouble()
                voiceEnd(turn)
                player.flush()
                send("""{"type":"heard","turn":$turn,"seconds":$seconds}""")
                ended += turn
                enqueued = 0; marks.clear(); doneTurn = null; clauseBase = 0; visemes.clear(); ownName.clear()
            }
            "turnDone" -> doneTurn = turn
        }
        // A nested object (a card) reaches the session as its JSON text, with its plain fields beside it as "card.kind", "card.seconds".
        val msg = HashMap<String, Any?>()
        for (k in d.keys()) {
            val v = d.opt(k).takeUnless { it == JSONObject.NULL }
            if (v is JSONObject) { msg[k] = v.toString(); for (sub in v.keys()) msg["$k.$sub"] = v.opt(sub).takeUnless { it == JSONObject.NULL || it is JSONObject || it is org.json.JSONArray } } else msg[k] = v
        }
        session.onServer(msg)
    }

    // ---- Microphone (audio thread): one 1280-sample frame every 80 ms while the mic runs ----

    // bt: the frame came from the Bluetooth speaker's own mic. It goes to Hub at a plain x4 (hard() in Pcm.kt), not through the soft knee.
    fun onMicFrame(frame: ShortArray, bt: Boolean = false) {
        val open = micOpen
        if (hearing) host.level(rms(frame, frame.size))
        val w = live
        if (w != null) { w.send(if (open) pcm(frame, bt) else SILENCE); return } // same-length silence keeps Hub's voice connection open
        if (!open && !carrying) return
        synchronized(early) { // not open yet: keep his words from the wake moment
            val now = live
            if (now != null) now.send(pcm(frame, bt)) else if (early.size < EARLY_MAX) early += pcm(frame, bt)
        }
    }

    // Mic thread, on the wake frame: the frames just before it (the end of the wake word, maybe his first word) and every frame after it are kept for Hub.
    fun carry(pre: List<Pair<ShortArray, Boolean>>) {
        synchronized(early) { early.clear(); for ((f, bt) in pre) early += pcm(f, bt) }
        carrying = true
    }

    private fun pcm(frame: ShortArray, bt: Boolean): ByteString {
        val b = ByteBuffer.allocate(frame.size * 2).order(ByteOrder.LITTLE_ENDIAN)
        // Faint noise, as capture.js adds: Flux split and lost words at the phone mic's exact-zero gaps.
        for (s in frame) b.putShort(((if (bt) hard(s.toInt(), BT_MIC_GAIN) else louder(s.toInt(), MIC_GAIN)) + (Random.nextFloat() - 0.5f) * 12f).toInt().coerceIn(-32768, 32767).toShort())
        b.flip()
        return b.toByteString()
    }

    // ---- Is Hub there? Asked at start and every 10 s, straight from the app (never through the page or its cache). ----

    private var checking = false
    private val health = object : Runnable {
        override fun run() {
            val hub = hubOrNull ?: return done(false)
            http.newCall(Request.Builder().url("$hub/").cacheControl(okhttp3.CacheControl.FORCE_NETWORK).header("Cache-Control", "no-cache").build()).enqueue(object : okhttp3.Callback {
                override fun onFailure(call: okhttp3.Call, e: java.io.IOException) = done(false)
                override fun onResponse(call: okhttp3.Call, response: Response) { val ok = response.code == 200; response.close(); done(ok) }
            })
        }
        fun done(ok: Boolean) { main.post { if (checking) { if (ok) session.onHubBack() else session.onHubDown(); main.postDelayed(this, RETRY_MS) } } }
    }
    fun startHealth() { if (!checking) { checking = true; main.post(health) } }
    fun stopHealth() { checking = false; main.removeCallbacks(health) }

    // Her voice: 24 kHz 16-bit mono through one AudioTrack, written in 80 ms pieces so the level follows the sound.
    private inner class Player {
        private var track: AudioTrack? = null
        private var queue = LinkedBlockingQueue<ByteArray>()
        private var writer: Thread? = null

        fun start() {
            stop()
            val t = newVoiceTrack()
            host.speaker()?.let { t.preferredDevice = it } // where the host wants his voice (the phone loudspeaker while a Bluetooth mic is in use), set before the first sound
            t.play()
            track = t
            val q = LinkedBlockingQueue<ByteArray>().also { queue = it }
            writer = Thread({
                try {
                    while (true) {
                        val pcm = boost(q.take())
                        var at = 0
                        while (at < pcm.size) {
                            val n = min(PIECE, pcm.size - at)
                            if (t.write(pcm, at, n) < 0) return@Thread failed(q)
                            if (q !== queue) return@Thread // flushed or stopped while writing
                            host.level(rmsBytes(pcm, at, n))
                            val piece = shorts(pcm, at, n)
                            mouthOpen = true
                            host.mouth(bands(piece, piece.size, PLAY_RATE))
                            at += n
                        }
                    }
                } catch (_: InterruptedException) { /* stopped */ } catch (_: IllegalStateException) { failed(q) }
            }, "desk-voice").also { it.start() }
        }

        // The writer ended on an audio error. If it was not stopped on purpose (its queue is still the current one),
        // the track is released and cleared, and Hub is asked to end the session: its 'ended' brings the robot back to waiting.
        private fun failed(q: LinkedBlockingQueue<ByteArray>) {
            main.post {
                if (q !== queue) return@post
                android.util.Log.e(TAG, "her voice stopped: audio write failed")
                stop()
                send(DeskSession.end("audio"))
            }
        }

        fun add(pcm: ByteArray) { queue.put(pcm) }
        fun routed(): android.media.AudioDeviceInfo? = try { track?.routedDevice } catch (_: Exception) { null }
        fun toSpeaker(d: android.media.AudioDeviceInfo) { try { track?.preferredDevice = d } catch (_: Exception) {} }
        fun played(): Long = track?.playbackHeadPosition?.toLong() ?: 0L // samples since start or the last flush

        // Drop what has not played yet; the count starts again from zero.
        fun flush() { if (track != null) start() }

        fun stop() {
            queue = LinkedBlockingQueue()
            writer?.interrupt(); writer = null
            track?.let { try { it.pause(); it.flush() } catch (_: IllegalStateException) {}; it.release() }
            track = null
        }
    }

    companion object {
        // Her voice track: 24 kHz 16-bit mono, media usage, time-stretched. Not playing yet. Shared with the mic test.
        fun newVoiceTrack(): AudioTrack {
            val size = maxOf(AudioTrack.getMinBufferSize(PLAY_RATE, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT), PIECE * 2)
            // Robin 16 Nov: on the call path his voice sounded thin, like a phone call. Media plays full range; the mic stays in call mode.
            val t = AudioTrack.Builder()
                .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
                .setAudioFormat(AudioFormat.Builder().setSampleRate(PLAY_RATE).setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
                .setBufferSizeInBytes(size).setTransferMode(AudioTrack.MODE_STREAM).build()
            t.setStartThresholdInFrames(1) // a short reply must still play: do not wait for a full buffer
            // Robin 13 Nov: she spoke too slowly. ElevenLabs v4 turbo ignores its speed setting (measured), so the phone time-stretches; pitch stays.
            t.playbackParams = PlaybackParams().setSpeed(SPEECH_SPEED).setPitch(1f)
            return t
        }
        const val TAG = "HubDesk"
        val HUB: String get() = Server.url
        val hubOrNull: String? get() = Server.urlOrNull
        const val RETRY_MS = 10_000L
        private const val PLAY_RATE = 24000
        private const val SPEECH_SPEED = 1.15f
        private const val PIECE = 3840 // bytes: 80 ms of her voice, so the level updates about 12 times a second
        private val SHAPE = Regex("[a-z]{1,4}") // a shape name goes into the page as a JSON string
        private const val EARLY_MAX = 50 // 4 s of his audio at most while the socket opens (it gives up at 3 s)
        private val SILENCE: ByteString = ByteArray(Wake.FRAME * 2).toByteString()

        // The level talkClient.ts shows: RMS against 8000, capped at 1.
        fun rms(s: ShortArray, n: Int): Float {
            var sum = 0.0
            for (i in 0 until n) sum += s[i].toDouble() * s[i]
            return if (n == 0) 0f else min(1.0, sqrt(sum / n) / 8000.0).toFloat()
        }
        fun shorts(b: ByteArray, from: Int, len: Int): ShortArray {
            val s = ShortArray(len / 2)
            ByteBuffer.wrap(b, from, len - len % 2).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().get(s)
            return s
        }
        fun rmsBytes(b: ByteArray, from: Int, len: Int): Float { val s = shorts(b, from, len); return rms(s, s.size) }
    }
}
