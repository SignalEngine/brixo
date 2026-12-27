package app.hub.desk

import androidx.lifecycle.Lifecycle
import androidx.activity.ComponentActivity
import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.MicrophoneDirection
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.NoiseSuppressor
import android.media.SoundPool
import android.os.PowerManager
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.util.concurrent.TimeUnit

// What the face page gets, and how it reaches the app. Main thread only.
object Desk {
    var latest = """{"app":"waiting","muted":false}"""  // re-sent when the page calls HubDesk.ready()
    var face: ((String) -> Unit)? = null                 // MainActivity: push a state into the WebView
    var level: ((Float) -> Unit)? = null
    var event: ((String, String) -> Unit)? = null        // MainActivity: any other page event (desk-mood, desk-card, desk-mouth), detail = JSON text
    var service: WakeService? = null
    var game: ((String) -> Unit)? = null             // MainActivity: start a game by name ("rps") on the camera
    var undock: (() -> Unit)? = null
    // MainActivity, while the face is on screen: take one photo. The callback gets the JPEG (or null), and whether the camera is not allowed.
    var camera: ((done: (jpeg: ByteArray?, denied: Boolean) -> Unit) -> Unit)? = null
}

// Owns the microphone for as long as the phone is on: listens for the wake word, and on a wake runs one talk session with Hub.
class WakeService : Service(), DeskHost {
    private var serviceInitialized = false
    private val main = Handler(Looper.getMainLooper())
    private lateinit var talk: TalkSocket
    private lateinit var session: DeskSession
    private lateinit var sounds: SoundPool
    private var chime = 0; private var muteTone = 0; private var unmuteTone = 0; private var beepTone = 0

    // One mic reader at a time, each with its own stop token: stopping one can never stop, or be undone by, the next.
    private class Reader(val tries: Int) { val hold = MicHold(); lateinit var thread: Thread; @Volatile var bt = false } // bt: opened on the Bluetooth speaker's mic. tries: earlier failed opens of this reopen
    private var reader: Reader? = null          // main thread only: the newest reader (it may still be opening while the old one feeds)
    private val relay = MicRelay<Reader> { it.hold.retire() } // which reader's frames are used, and every reader still open
    @Volatile private var rec: AudioRecord? = null // the live mic, for the audio report
    @Volatile private var aecOn = false
    @Volatile private var inCall = false      // a talk session is open (call mode on)
    @Volatile private var liveMic: MicSetup = MicSetup.DEFAULT // the setup the live mic was opened with
    @Volatile private var liveSetup = MicSetup.DEFAULT.id // the setup the live mic was opened with, for the audio report
    // The Bluetooth speaker's own mic, live talk only. OFF: not in use. STARTING: its call link was asked for. READY: the link is up; the mic moves
    // over when he is not mid-sentence. ON: the mic was reopened on it. Main thread only, except btMic (the mic thread reads it).
    private enum class Bt { OFF, STARTING, READY, ON }
    private var bt = Bt.OFF
    private var btDev: AudioDeviceInfo? = null    // the Bluetooth input being started or used
    private var btIndex = 0                       // its place among the external mics (it names a mic that has no name)
    private var btAskedAt = 0L                    // when its call link was asked for (elapsedRealtime)
    private var btWhy = ""                        // the last Bluetooth-mic log line of this talk, for the audio report
    private var micHint: String? = null           // the one line on the face during a talk: "speaker mic", "phone mic", or null
    private var btBlocked = false                 // this talk session was opened by a timer alarm: no Bluetooth mic in it
    private var ringing = false                   // a timer-alarm session is being opened: it keeps the phone mic
    @Volatile private var btMic: MicSetup? = null // set while bt is ON: the mic opens on this setup
    @Volatile private var testing = false               // main thread only: the mic test holds the microphone
    private var testCall = false                        // main thread only: the hold also took call mode (the mic test does, Teach Jarvis does not)
    // The wake models load once: a mic reopen (call mode on/off) then takes milliseconds, so words said right after the wake word are kept.
    // Shared by readers, so every use holds its lock (a slow old reader can overlap the new one for up to 500 ms).
    private val wakeLazy = lazy { Wake(asset("melspectrogram.onnx"), asset("embedding_model.onnx"), *WAKE_MODELS.map(::asset).toTypedArray()) }
    private val wake: Wake by wakeLazy
    private var micWanted = false               // main thread only: not muted, not stopping
    private var started = false
    private var stopping = false
    @Volatile private var detecting = false
    @Volatile private var resetWake = false
    @Volatile private var cutWatch = false  // a reply is being thought of or spoken: the wake word is watched for over his voice
    @Volatile private var cutPeak = 0f      // the highest wake score in this watch, for the log
    private val near = WakeNear() // near misses of the wake word, for Hub's log (reader thread only)
    @Volatile private var wakeScore = -1f   // what opened this session, for Hub's log: the wake word's score, or -1 for a timer ring
    @Volatile private var wakeModel = ""    // which wake model fired (talk log)
    private val loss = MicLoss(GAP_WINDOW_MS, 80) // micGapMs + lostMs in the first 3 s after a wake (under the relay's lock)
    private val pre = ArrayDeque<Pair<ShortArray, Boolean>>() // the last PRE_FRAMES mic frames (mic thread only)
    private val wakeAudioRing = ArrayDeque<ShortArray>() // last 2 s of mic frames, independent of the talk pre-roll (mic thread only)
    private var wakeAudioHead: List<ShortArray>? = null  // the 2 s before a wake while the 1 s after it is collected (mic thread only)
    private val wakeAudioTail = ArrayList<ShortArray>()
    private var wakeAudioAt = 0L // elapsedRealtime of the wake: a clip whose 1 s tail took far longer spans a mic restart and is dropped (review r1 P3)
    private var wakeAudioMeta: Triple<String, Float, String>? = null // model, score, ISO time
    private val wakeAudioHttp = OkHttpClient.Builder().addInterceptor(Server.bearer).connectTimeout(3, TimeUnit.SECONDS).callTimeout(15, TimeUnit.SECONDS).build()
    @Volatile private var wakeAt = 0L       // when the wake word was detected (elapsedRealtime), until the face has been told
    private var lastWakeMs = -1L
    private lateinit var alarm: SoundPool    // the timer's end: alarm stream, so it sounds at alarm volume like a kitchen timer
    private var alarmChime = 0
    private var timerLock: PowerManager.WakeLock? = null // keeps the CPU awake until the timer ends, even muted with the screen off
    private var timerEndsAt = 0L            // main thread only: when the timer ends (wall clock ms), 0 = no timer
    private val cook = CookAlarms()          // main thread only: the cook timers the face handed over (cooking v2); each beeps by itself
    private var cookRinging = false
    private var timerRinging = false // the plain timer's alarm is sounding: from time's up to its last round, or until timer() is called
    val alarmRinging: Boolean get() = timerRinging || cookRinging // main thread only
    private var cookRounds = 0
    private var cookRingStart = 0L
    private var cookLock: PowerManager.WakeLock? = null
    private val COOK = Any()                  // tags every cook alarm step, so a stop removes them all at once
    val timerRunning: Boolean get() = timerEndsAt > 0L || cook.list.isNotEmpty() || cookRinging // main thread only: Teach Jarvis does not start while a timer runs (its alarm would be in the clips)

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        Server.load(this)
        if (!wakeMayStart(BuildConfig.BRIXO_PAIRING_PREVIEW, Server.pairing)) { stopSelf(); return }
        serviceInitialized = true
        Mode.ensure(this)
        getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel(CHANNEL, "Brixo", NotificationManager.IMPORTANCE_LOW))
        sounds = SoundPool.Builder().setMaxStreams(2)
            .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()).build()
        chime = sounds.load(this, R.raw.chime, 1); muteTone = sounds.load(this, R.raw.mute, 1); unmuteTone = sounds.load(this, R.raw.unmute, 1); beepTone = sounds.load(this, R.raw.beep, 1)
        val alarmAudio = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
        alarm = SoundPool.Builder().setMaxStreams(1).setAudioAttributes(alarmAudio).build()
        alarmChime = alarm.load(this, R.raw.chime, 1)
        talk = TalkSocket(this)
        session = DeskSession(talk, muted = prefs().getBoolean(MUTED, false), quiet = prefs().getBoolean(QUIET, false))
        talk.session = session
        Desk.service = this
        getSystemService(AudioManager::class.java).let { am -> am.registerAudioDeviceCallback(btDevices, main); am.addOnCommunicationDeviceChangedListener(mainExecutor, btComm) }
        // A timer that was running when the service last stopped: still in the future, it runs on; already past, it is dropped without a sound.
        val stored = prefs().getLong(TIMER, 0L)
        if (stored > System.currentTimeMillis()) { timerEndsAt = stored; arm(stored - System.currentTimeMillis()) }
        else if (stored != 0L) prefs().edit().remove(TIMER).apply()
        // Cook timers that were running: the ones still in the future run on.
        val nowMs = System.currentTimeMillis()
        cook.load(prefs().getString(COOK_ALARMS, "") ?: "", nowMs); cookArm(nowMs)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (!wakeMayStart(BuildConfig.BRIXO_PAIRING_PREVIEW, Server.pairing)) {
            Log.i(TAG, "pairing required before background talk can start")
            stopSelf(startId); return START_NOT_STICKY
        }
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            Log.w(TAG, "no microphone permission: open Brixo and allow it")
            stopSelf(); return START_NOT_STICKY
        }
        try {
            startForeground(NOTE_ID, note(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
        } catch (e: Exception) { // Android can refuse a microphone service started from the background (after a reboot): opening the app starts it
            Log.e(TAG, "foreground service refused", e)
            stopSelf(); return START_NOT_STICKY
        }
        talk.startHealth()
        if (!started) {
            started = true
            state(session.state)
        }
        syncMode() // every start: a restart or a second start must not leave the mic in the wrong mode
        return START_STICKY
    }

    override fun onDestroy() {
        if (!serviceInitialized) { super.onDestroy(); return }
        stopping = true
        main.removeCallbacks(btPoll)
        getSystemService(AudioManager::class.java).let { am -> am.unregisterAudioDeviceCallback(btDevices); am.removeOnCommunicationDeviceChangedListener(btComm) }
        main.removeCallbacks(timeUp) // the end time stays stored: the next start re-arms it
        main.removeCallbacksAndMessages(ALARM); releaseLock()
        main.removeCallbacks(cookUp); main.removeCallbacksAndMessages(COOK); cookLock?.let { if (it.isHeld) it.release() }; cookLock = null // the saved list stays: the next start re-arms it
        stopMic(); talk.stopHealth(); talk.close(); sounds.release(); alarm.release()
        if (wakeLazy.isInitialized()) synchronized(wake) { wake.close() }
        if (Desk.service === this) Desk.service = null
        super.onDestroy()
    }

    // MainActivity's mode changed or it came back (main thread posts). The service reconciles the mic with Mode.docked; safe to call any number of times.
    fun modeChanged() { main.post { syncMode() } }

    // In the hand: no talk, no wake word (the mic test or teach owns the mic while testing). Docked: the wake word listens.
    private fun syncMode() {
        if (stopping) return
        if (!Mode.docked) { if (!testing) { session.onUndock(); stopMic() } }
        else if (!session.muted && !testing && session.idle) {
            detecting = true
            if (reader == null) resetWake = true
            startMic()
        }
        getSystemService(NotificationManager::class.java).notify(NOTE_ID, note())
    }

    // The face was tapped.
    fun toggleMute() {
        session.toggleMute()
        prefs().edit().putBoolean(MUTED, session.muted).apply()
        sounds.play(if (session.muted) muteTone else unmuteTone, 1f, 1f, 1, 0, 1f)
        if (session.muted) stopMic() else if (!testing) startMic() // muted: the microphone is really off, and Android's green dot goes away
        getSystemService(NotificationManager::class.java).notify(NOTE_ID, note())
    }

    // The face's Menu button or back gesture (MainActivity, main thread): any talk ends. state() reaches MainActivity before this returns.
    fun endTalkForMenu() { session.onMenuBack() }

    // The camera saw him wave (MainActivity, main thread). true = Jarvis was speaking and the wave stopped him; false = it was only a wave.
    // seenAt: the frame's SystemClock.elapsedRealtime(). The logged ms is wave seen -> sound cut on the phone (the speaker's own output delay is not in it).
    // The wake word was heard while a reply is being thought of or spoken (mic thread -> main). The session cuts him only while he is speaking.
    // heardAt: SystemClock.elapsedRealtime() of the frame that crossed the line. The logged ms is that frame -> sound cut on the phone
    // (the word itself, the model's own delay and the speaker's output delay are not in it).
    private fun wakeOver(score: Float, heardAt: Long) {
        var ms = -1L
        when (session.onWakeCut(score) { (SystemClock.elapsedRealtime() - heardAt).also { ms = it } }) {
            WakeCut.CUT -> Log.i(TAG, "wake-cut: score ${DeskSession.two(score)}, sound cut $ms ms after the wake word was heard")
            WakeCut.OWN -> Log.i(TAG, "wake-cut skipped: his own line says the name (score ${DeskSession.two(score)})")
            WakeCut.NO -> cutHush = 0 // not speaking yet: a later "Jarvis" in his reply must still count (review r1 P2)
        }
    }

    // A press and hold on the face. Not while the mic test holds the microphone.
    fun tapTalk() { main.post { if (talkAllowed(Mode.docked, testing, stopping) && session.idle) { wakeScore = -1f; session.onHold() } } }

    // The face's Stop key (MainActivity's Bridge).
    fun stopTalk() { main.post { if (!stopping && !testing) session.onStopTap() } }

    // The game menu's Russian tile was picked (FaceWatch's worker thread -> main). Not while the mic test holds the microphone.
    fun menuRussian() { main.post { if (talkAllowed(Mode.docked, testing, stopping)) { wakeScore = -1f; session.onMenuRussian() } } }
    // The Engineer tile.
    fun menuEngineer() { main.post { if (talkAllowed(Mode.docked, testing, stopping)) { wakeScore = -1f; session.onMenuEngineer() } } }
    private fun canTakeCall() = callAllowed(talkAllowed(Mode.docked, testing, stopping), session.idle, session.muted, alarmRinging)
    // The page says Engineer has a call due (MainActivity's Bridge, on a WebView thread). The answer goes back at once; the talk is checked again on main.
    fun engineerCall(): Boolean {
        if (!canTakeCall()) return false
        main.post { if (canTakeCall()) { wakeScore = -1f; session.onEngineerCall() } }
        return true
    }
    // An app tile (the name is one of GameMenu.APPS, never free text).
    fun menuApp(name: String) { main.post { if (talkAllowed(Mode.docked, testing, stopping)) { wakeScore = -1f; session.onMenuApp(name) } } }
    // A mood tile uses the same server voice-mood path as "Brixo, be grumpy".
    fun menuMood(name: String) { main.post { if (talkAllowed(Mode.docked, testing, stopping)) { wakeScore = -1f; session.onMenuMood(name) } } }

    fun waveStop(seenAt: Long): Boolean {
        var ms = -1L
        val stopped = session.onWave { (SystemClock.elapsedRealtime() - seenAt).also { ms = it } }
        if (stopped) Log.i(TAG, "wave stop: sound cut $ms ms after the wave was seen")
        return stopped
    }

    // ---- DeskHost ----

    override fun state(app: String) {
        val json = JSONObject().put("app", app).put("muted", session.muted)
        session.heard?.let { json.put("heard", it) }
        session.ask?.let { json.put("ask", it) }
        if (session.quiet) json.put("quiet", true)
        BtLink.hint(micHint, app, session.quiet)?.let { json.put("hint", it) } // drawn top left by the face page (desk-hint)
        if (timerEndsAt > 0) json.put("timerEndsAt", timerEndsAt)
        Desk.latest = json.toString()
        val face = Desk.face
        face?.invoke(Desk.latest)
        val t = wakeAt
        if (app == "listening" && t != 0L) { // wake word -> the face was told: the "I heard you" time
            wakeAt = 0
            lastWakeMs = if (face != null) SystemClock.elapsedRealtime() - t else -1
            Log.i(TAG, if (face != null) "wake-to-face $lastWakeMs ms" else "wake-to-face: no face page attached")
            getSystemService(NotificationManager::class.java).notify(NOTE_ID, note())
        }
        btSwap() // the link may be up and waiting for him to finish his sentence
    }

    override fun level(v: Float) { main.post { Desk.level?.invoke(v) } } // called from the audio threads
    override fun face(event: String, json: String) { Desk.event?.invoke(event, json) } // main thread, from the session
    override fun mouth(b: FloatArray) { main.post { Desk.event?.invoke("desk-mouth", "[${b[0]},${b[1]},${b[2]}]") } } // called from the audio thread
    override fun detector(on: Boolean) {
        if (on) resetWake = true
        detecting = on
    }
    // The watch ends with one row in Hub's log (a 'devices' message is logged as it is): the highest score while he thought and spoke.
    // "He kept talking" then shows whether the word was nearly heard or not at all.
    @Volatile private var cutHush = 0 // frames left in which a new cut is not posted (one word = one cut)
    override fun wakeWatch(on: Boolean) {
        if (on) { cutPeak = 0f; cutHush = 0; resetWake = true; cutWatch = true; return }
        if (!cutWatch) return
        cutWatch = false
        val peak = DeskSession.two(cutPeak)
        Log.i(TAG, "wake watch over: peak score $peak")
        talk.send("""{"type":"devices","wakePeak":$peak}""")
    }

    // The assistant heard its own voice. The phone's echo canceller only gets her sound as its reference in call mode
    // (LiveKit and WebRTC set it; Qualcomm's echo-reference path is tied to it), so call mode is on while a talk session is open,
    // with her voice kept on the loudspeaker, not the earpiece.
    // The Bluetooth speaker's call link is asked for here too (btStart), but never for the mic test or a timer alarm.
    override fun ringOpen() = ringing
    override fun callMode(on: Boolean) {
        inCall = on
        val am = getSystemService(AudioManager::class.java)
        if (on) {
            am.mode = AudioManager.MODE_IN_COMMUNICATION
            am.availableCommunicationDevices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }?.let { am.setCommunicationDevice(it) }
            btBlocked = ringing // a timer-alarm session keeps the phone mic for its whole life, also when the speaker connects later (review r1 P2)
            if (!testing && !ringing) btStart("talk opened")
        } else { btBlocked = false; btEnd(); am.clearCommunicationDevice(); am.mode = AudioManager.MODE_NORMAL }
        // the mic's input path is picked when it opens, so reopen it in the new mode; never while muted (mute is closing it)
        if (reader != null && !session.muted) reopenMic()
    }

    override fun savedSetup(): MicSetup? = liveMic.takeIf { inCall }
    override fun speaker(): AudioDeviceInfo? = getSystemService(AudioManager::class.java).getDevices(AudioManager.GET_DEVICES_OUTPUTS).let { o -> o.getOrNull(MicSetups.liveVoiceOutIndex(o.map { it.type }, bt != Bt.OFF)) }

    // What the mic and speaker really are right now, sent to Hub's log once a talk session opens.
    override fun audioReport(): String {
        val am = getSystemService(AudioManager::class.java)
        val mics = JSONArray()
        try { rec?.activeMicrophones?.forEach { m -> mics.put(JSONObject().put("name", m.description).put("addr", m.address).put("where", m.location).put("pos", "${m.position.x},${m.position.y},${m.position.z}")) } } catch (_: Exception) {}
        val all = JSONArray() // every mic the phone has, to pick the best one for a desk talker
        try { am.microphones.forEach { m -> all.put(JSONObject().put("name", m.description).put("addr", m.address).put("where", m.location).put("dir", m.directionality).put("pos", "${m.position.x},${m.position.y},${m.position.z}").put("orient", "${m.orientation.x},${m.orientation.y},${m.orientation.z}")) } } catch (_: Exception) {}
        return JSONObject().put("type", "devices").put("wakeScore", DeskSession.two(wakeScore)).put("wakeModel", if (wakeScore < 0) "" else wakeModel).put("mode", am.mode).put("out", am.communicationDevice?.type ?: -1)
            .put("callVol", "${am.getStreamVolume(AudioManager.STREAM_VOICE_CALL)}/${am.getStreamMaxVolume(AudioManager.STREAM_VOICE_CALL)}")
            .put("setup", liveSetup).put("routed", rec?.routedDevice?.address ?: "").put("routedType", rec?.routedDevice?.type ?: -1).put("bt", bt.name.lowercase()).put("btWhy", btWhy).put("aec", AcousticEchoCanceler.isAvailable()).put("aecOn", aecOn).put("ns", NoiseSuppressor.isAvailable()).put("mics", mics).put("allMics", all).toString()
    }

    // ---- The Bluetooth speaker's own mic, in live talk only (the wake word keeps the phone mic). Main thread. ----
    // Robin 16 Nov: the phone's mics hear Jarvis far louder than him; the speaker's mic sits by him (mic test 21:48: his "stop" peaks -20 dBFS, Jarvis -54).
    // The call link (SCO) is unreliable: 1 to 2.5 s to start, gone when the speaker sleeps or is out of range. So the talk always starts on the phone mic,
    // the link is asked for beside it, and every way it can fail ends in btDrop: phone mic again, talk still open. His voice plays from the phone
    // loudspeaker meanwhile (speaker()): a Bluetooth speaker plays no music while its call mic is open.

    private val btPoll = Runnable { btStep() }

    // A talk has opened (or the speaker was switched on during one): ask Android for the call link to a connected Bluetooth mic.
    private fun btStart(why: String) {
        if (bt != Bt.OFF || !inCall || testing || btBlocked) return
        val am = getSystemService(AudioManager::class.java)
        val mics = try { externalMics(this) } catch (_: Exception) { emptyList() }
        if (MicSetups.liveUsbIndex(mics.map { it.type }) >= 0) {
            btWhy = "skip: USB mic in use"; Log.i(TAG, "bt mic $btWhy"); return
        }
        val i = MicSetups.liveBtIndex(mics.map { it.type })
        if (i < 0) { btWhy = "skip: no Bluetooth mic connected"; Log.i(TAG, "bt mic $btWhy"); return } // as before; the audio report carries the line
        val dev = mics[i]
        btDev = dev; btIndex = i; btAskedAt = SystemClock.elapsedRealtime()
        val out = am.availableCommunicationDevices.firstOrNull { it.type == dev.type }
        if (out == null || !am.setCommunicationDevice(out)) {
            btLog("skip", if (out == null) "not a call device" else "route refused")
            btDev = null
            return btFace("phone mic")
        }
        bt = Bt.STARTING
        btLog("start", why)
        btFace("phone mic")
        main.postDelayed(btPoll, BtLink.POLL_MS)
    }

    // The link is polled, never waited for: the talk goes on meanwhile.
    private fun btStep() {
        val dev = btDev
        if (bt != Bt.STARTING || dev == null) return
        val am = getSystemService(AudioManager::class.java)
        when (BtLink.step(am.communicationDevice?.type, dev.type, SystemClock.elapsedRealtime() - btAskedAt)) {
            BtLink.Step.WAIT -> main.postDelayed(btPoll, BtLink.POLL_MS)
            BtLink.Step.GIVE_UP -> btDrop("link did not start in ${BtLink.WAIT_MS} ms")
            BtLink.Step.UP -> { bt = Bt.READY; btLog("up", "call link is up"); btSwap() }
        }
    }

    // The link is up: the mic is reopened on the speaker when he is not mid-sentence. Called again from state() on every new face state.
    private fun btSwap() {
        val dev = btDev
        if (bt != Bt.READY || dev == null || !BtLink.swapNow(session.state)) return
        bt = Bt.ON
        btMic = MicSetups.ext(extMic(dev), btIndex)
        if (reader != null && !session.muted) reopenMic()
    }

    // The mic thread read its first frame on the Bluetooth setup, and Android says that mic is the one recording.
    private fun btLive() {
        if (bt != Bt.ON) return
        btLog("on", "speaker mic is recording")
        btFace("speaker mic")
    }

    // Any way the Bluetooth mic is lost or never came: the talk carries on with the phone mic. Safe to call twice.
    private fun btDrop(why: String) {
        if (bt == Bt.OFF) return
        main.removeCallbacks(btPoll)
        bt = Bt.OFF; btMic = null
        speakerBack(getSystemService(AudioManager::class.java)) // the call route never stays on the Bluetooth speaker
        btLog("off", why)
        btDev = null
        btFace("phone mic")
        // the mic reopens on the saved or default setup. Also before ON: asking for the call link can move the running phone-mic recorder onto
        // the Bluetooth mic by itself, and that route is now gone (review r1 P1).
        // Always rebuilt, never on a route check: after speakerBack the reported route can already read "phone" or null (review r2 P1).
        if (reader != null && !session.muted) reopenMic()
    }

    // The talk is over (callMode(false), which then clears the call route and the mode): nothing of the Bluetooth mic is kept.
    private fun btEnd() {
        main.removeCallbacks(btPoll)
        if (bt != Bt.OFF) Log.i(TAG, "bt mic off: talk ended")
        bt = Bt.OFF; btMic = null; btDev = null; btAskedAt = 0L; btWhy = ""; micHint = null
    }

    private fun btFace(hint: String) { micHint = hint; state(session.state) }

    // One line per route change: logcat always, and a 'devices' row in Hub's talk log when the socket is open (Hub logs it as it is).
    // It carries what Android really applied, never what was asked: the mic's routed device, the call device, the setup the mic was opened with.
    private fun btLog(event: String, why: String) {
        val am = getSystemService(AudioManager::class.java)
        btWhy = "$event: $why"
        val row = JSONObject().put("type", "devices").put("btMic", event).put("why", why).put("name", btDev?.productName?.toString() ?: "")
            .put("ms", SystemClock.elapsedRealtime() - btAskedAt).put("routed", try { rec?.routedDevice?.type ?: -1 } catch (_: Exception) { -1 })
            .put("commOut", am.communicationDevice?.type ?: -1).put("setup", liveSetup).put("voiceWant", speaker()?.type ?: -1)
            .put("mediaVol", "${am.getStreamVolume(AudioManager.STREAM_MUSIC)}/${am.getStreamMaxVolume(AudioManager.STREAM_MUSIC)}").put("state", session.state)
        Log.i(TAG, "bt mic $row")
        talk.send(row.toString())
    }

    // The speaker was switched off or went out of range (drop), or was switched on during a talk (start). Android calls these on the main thread.
    private val btDevices = object : AudioDeviceCallback() {
        override fun onAudioDevicesRemoved(removed: Array<AudioDeviceInfo>) { val d = btDev ?: return; if (removed.any { it.id == d.id }) btDrop("speaker disconnected") }
        override fun onAudioDevicesAdded(added: Array<AudioDeviceInfo>) { if (added.any { it.isSource && MicSetups.liveBtIndex(listOf(it.type)) == 0 }) btStart("speaker connected") }
    }
    // Android moved the call route off the speaker by itself: its call link dropped while the speaker stayed paired.
    private val btComm = AudioManager.OnCommunicationDeviceChangedListener { d ->
        val want = btDev
        if ((bt == Bt.READY || bt == Bt.ON) && want != null && d?.type != want.type) btDrop("call link dropped: the call device is now type ${d?.type ?: -1}")
    }

    // ---- Timer: kept by the phone, so it survives a page reload and the end of the talk session; it ends exactly once ----

    override fun timer(seconds: Int) {
        main.removeCallbacks(timeUp); main.removeCallbacksAndMessages(ALARM); timerRinging = false; releaseLock(); if (!cookRinging) alarmVolume(false)
        timerEndsAt = if (seconds > 0) System.currentTimeMillis() + seconds * 1000L else 0L
        if (timerEndsAt > 0) { prefs().edit().putLong(TIMER, timerEndsAt).apply(); arm(seconds * 1000L) }
        else prefs().edit().remove(TIMER).apply()
        state(session.state) // the face gets the end time (or loses it) now
    }

    private val timeUp = Runnable {
        timerEndsAt = 0L
        prefs().edit().remove(TIMER).apply()
        state(session.state)
        alarmVolume(true); alarmRounds = 0; timerRinging = true; alarmRound.run()
        Desk.event?.invoke("desk-card", TIMES_UP) // stays on the face until it is tapped (or he is seen). shortcut: lost if the activity is not alive at that moment (the chime still plays); persist it if that happens in use
    }
    override fun chime() { sounds.play(chime, 1f, 1f, 1, 0, 1f) }
    override fun beep() { sounds.play(beepTone, 1f, 1f, 1, 0, 1f) }
    override fun quiet(on: Boolean) { prefs().edit().putBoolean(QUIET, on).apply() }
    // Hub heard "rock paper scissors" and has ended the talk: the face page's activity starts the game. No face on screen: nothing to play on.
    override fun game(name: String) { val start = Desk.game; Log.i(TAG, if (start != null) "game $name: started by voice" else "game $name: no face page on screen"); start?.invoke(name) }

    private fun arm(ms: Long) {
        timerLock = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "hubdesk:timer")
            .apply { acquire(ms + ALARM_LOCK_TAIL_MS) } // the timeout frees it even if the service dies
        main.postDelayed(timeUp, ms)
    }
    // Robin 11-22: the alarm was too quiet. The alarm stream goes to full while it rings and back to his level after.
    private var savedAlarmVol = -1
    private fun alarmVolume(loud: Boolean) {
        val am = getSystemService(AudioManager::class.java)
        try {
            if (loud) { if (savedAlarmVol < 0) savedAlarmVol = am.getStreamVolume(AudioManager.STREAM_ALARM); am.setStreamVolume(AudioManager.STREAM_ALARM, am.getStreamMaxVolume(AudioManager.STREAM_ALARM), 0) }
            else if (savedAlarmVol >= 0) { am.setStreamVolume(AudioManager.STREAM_ALARM, savedAlarmVol, 0); savedAlarmVol = -1 }
        } catch (e: SecurityException) { Log.w(TAG, "alarm volume not changed: ${e.message}") } // Do Not Disturb can refuse it
    }
    private fun releaseLock() { timerLock?.let { if (it.isHeld) it.release() }; timerLock = null }

    // ---- Cook timers (cooking v2): the face sends the whole list each time it changes. Each end beeps here, with no help from the page. ----

    /** {"run":[{"name","inMs"}],"ring":n}: replaces the list; ring 0 silences a cook alarm that is sounding. */
    fun cookAlarms(json: String) {
        val p = CookAlarms.parse(json) ?: return
        val now = System.currentTimeMillis()
        cook.set(p.first, now)
        prefs().edit().putString(COOK_ALARMS, cook.save()).apply()
        cookArm(now)
        if (p.second == 0 && cookRinging) cookStopRing()
    }
    private fun cookArm(now: Long) {
        main.removeCallbacks(cookUp)
        cookLock?.let { if (it.isHeld) it.release() }; cookLock = null
        val next = cook.nextIn(now) ?: return
        cookLock = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "hubdesk:cook")
            .apply { acquire((cook.lastIn(now) ?: next) + ALARM_LOCK_TAIL_MS) } // the timeout frees it even if the service dies
        main.postDelayed(cookUp, next)
    }
    private val cookUp = Runnable {
        if (stopping) return@Runnable
        val now = System.currentTimeMillis()
        val names = cook.due(now)
        prefs().edit().putString(COOK_ALARMS, cook.save()).apply()
        cookArm(now)
        if (names.isEmpty()) return@Runnable
        Log.i(TAG, "cook alarm: ${names.joinToString()}") // no "Time's up" card: the face draws the done screen itself
        if (!cookRinging) { cookRinging = true; cookRounds = 0; cookRingStart = SystemClock.elapsedRealtime(); alarmVolume(true); cookRound.run() }
    }
    private val cookRound: Runnable = Runnable {
        if (stopping || !cookRinging) return@Runnable
        for (i in 0 until TIMER_CHIMES) main.postDelayed({ if (!stopping && cookRinging) alarm.play(alarmChime, 1f, 1f, 1, 0, 1f) }, COOK, i * TIMER_CHIME_GAP_MS)
        if (talkAllowed(Mode.docked, testing, stopping)) { ringing = true; wakeScore = -1f; try { session.onRing() } finally { ringing = false } } // chimes only (mic test, or in the hand) while the mic test holds the microphone
        if (SystemClock.elapsedRealtime() - cookRingStart > COOK_RING_MAX_MS) { cookStopRing(); return@Runnable }
        main.postDelayed(cookRound, COOK, if (++cookRounds < ALARM_ROUNDS) ALARM_ROUND_GAP_MS else COOK_ROUND_SLOW_MS)
    }
    private fun cookStopRing() { main.removeCallbacksAndMessages(COOK); cookRinging = false; alarmVolume(false) }

    // Menu or back on the face (DeskSession.onMenuBack): the same two calls a spoken "stop" ends in. Hub's 0-second timer card calls timer(0);
    // the face's alarms list with ring 0 calls cookStopRing. timer(0) only while it rings: it would also cancel a countdown still running.
    override fun silenceRing() { if (timerRinging) timer(0); if (cookRinging) cookStopRing() }

    // Time's up: chimes on the alarm stream, ALARM_ROUNDS times. Each round also opens a listening session (no wake word), so a shout of "stop" ends it.
    private val ALARM = Any() // tags every alarm step, so a new or cancelled timer removes them all at once
    private var alarmRounds = 0
    private val alarmRound: Runnable = Runnable {
        if (stopping) return@Runnable
        for (i in 0 until TIMER_CHIMES) main.postDelayed({ if (!stopping) alarm.play(alarmChime, 1f, 1f, 1, 0, 1f) }, ALARM, i * TIMER_CHIME_GAP_MS)
        if (talkAllowed(Mode.docked, testing, stopping)) { ringing = true; wakeScore = -1f; try { session.onRing() } finally { ringing = false } } // the mic test holds (or he is in the hand) the microphone: chimes only. Otherwise ignored while muted or while a session is already open. ringing: this session keeps the phone mic
        if (++alarmRounds < ALARM_ROUNDS) main.postDelayed(alarmRound, ALARM, ALARM_ROUND_GAP_MS) else main.postDelayed({ timerRinging = false; releaseLock(); alarmVolume(false) }, ALARM, ALARM_ROUND_GAP_MS)
    }

    // ---- Microphone: one AudioRecord, shared by the wake word and the talk socket ----

    // The mic is reopened (a new input path) without a hole: the old reader feeds until the new one reads its first frame.
    // After REOPEN_TRIES failed opens beside it (a phone that allows one recorder), the old one is closed first: the old gap, but call mode still applies.
    private fun reopenMic(tries: Int = 0) {
        if (reader == null) return
        reader = null
        startMic(tries)
    }

    private fun startMic(tries: Int = 0) {
        if (!Mode.docked) return stopMic() // in the hand: no wake word (Robin 18 Dec: it kept interrupting him)
        micWanted = true
        if (reader != null) return
        val me = Reader(tries)
        reader = me
        val after = if (tries >= REOPEN_TRIES) relay.live() else null
        relay.start(me, overlap = after == null)
        me.thread = Thread({
            val bytes = micBufferBytes()
            var mic: OpenMic? = null
            var rec: AudioRecord? = null
            try {
                // The saved mic setup is used only while a talk session is open; the wake word keeps the default.
                // The Bluetooth speaker's own mic, once its call link is up and the mic may move (btMic), goes before the saved setup.
                val viaBt = if (inCall) btMic else null
                me.bt = viaBt != null
                val inputs = if (inCall && viaBt == null) try { externalMics(this) } catch (_: Exception) { emptyList() } else emptyList()
                val usbIndex = MicSetups.liveUsbIndex(inputs.map { it.type })
                val usbSetup = inputs.getOrNull(usbIndex)?.let { MicSetups.ext(extMic(it), usbIndex) }
                val setup = viaBt ?: usbSetup ?: (if (inCall) (MicSetups.decode(prefs().getString(MicSetups.KEY, null)) ?: MicSetup.DEFAULT) else MicSetup.DEFAULT)
                after?.let { joinReader(it) }
                mic = if (setup == MicSetup.DEFAULT) openWakeMic(this) else openMic(this, setup, bytes)
                rec = mic.rec
                if (!mic.rec.let { r -> me.hold.attach { r.stop() } }) return@Thread // retired while opening: close it (finally)
                aecOn = mic.aecOn
                liveSetup = setup.id; liveMic = setup
                if (mic.preferredOk == false) Log.w(TAG, "saved mic ${setup.addr} not found: default routing")
                this.rec = rec
                val frame = ShortArray(Wake.FRAME)
                var onBt = viaBt != null
                var btFrames = 0
                var movedToBt = false
                val wantType = mic.wantType
                while (!me.hold.stopped) {
                    var n = 0
                    while (n < frame.size) {
                        val r = rec.read(frame, n, frame.size - n)
                        if (r <= 0) { if (!me.hold.stopped) Log.e(TAG, "microphone read failed: $r"); return@Thread } // retired: its recorder was stopped
                        n += r
                    }
                    if (me.hold.stopped) break // stopped while reading: this frame goes nowhere
                    if (!relay.frame(me) { // one reader at a time; the old one feeds until this one's first frame
                    val e = relay.epoch // callbacks below act unless the mic was stopped since (a takeover keeps them: the audio ran on)
                    // A phone-mic recorder in a talk can be moved onto the Bluetooth mic by Android once the call link is up (review r1 P1):
                    // its frames then get the Bluetooth gain too, so the gain follows the mic that really records. Checked on every frame,
                    // so the first question gets the right gain from its first frame on the speaker mic (review r2 P1).
                    if (!onBt && inCall) {
                        val moved = try { MicSetups.liveBtIndex(listOfNotNull(rec.routedDevice?.type)) == 0 } catch (_: Exception) { false }
                        if (moved != movedToBt) { movedToBt = moved; Log.i(TAG, "bt mic: the ${setup.id} recorder is ${if (moved) "now" else "no longer"} on the Bluetooth mic") }
                    }
                    if (onBt && btFrames++ % BtLink.CHECK_FRAMES == 0) { // the first frame, then every 2 s: is the Bluetooth mic really the one recording?
                        val t = try { rec.routedDevice?.type } catch (_: Exception) { null }
                        if (t == null || t != wantType) { onBt = false; main.post { if (relay.epoch == e) btDrop("mic is routed to type ${t ?: -1}") } }
                        else if (btFrames == 1) main.post { if (relay.epoch == e) btLive() }
                    }
                    loss.frame(SystemClock.elapsedRealtime(), frame.all { it.toInt() == 0 })?.let { (g, lost) -> val zf = loss.zeroFirst; val zl = loss.zeroLast; main.post { talk.send("""{"type":"devices","micGapMs":$g,"lostMs":$lost,"zeroFromMs":$zf,"zeroToMs":$zl,"mic":"$liveSetup"}""") } }
                    if (detecting) {
                        var by = 0; var hit = -1; var hitScore = 0f // read inside the lock: a skipped feed (stopping) must not reuse an old fire
                        val score = synchronized(wake) { if (stopping) 0f else { if (resetWake) { resetWake = false; wake.reset(); near.reset() }; wake.feed(frame, Wake.IDLE_AT).also { by = wake.lastModel; hit = wake.fired; if (hit >= 0) hitScore = wake.firedScore } } }
                        near.feed(score, by, frame, SystemClock.elapsedRealtime())?.let { m ->
                            val routed = try { rec.routedDevice?.type ?: -1 } catch (_: Exception) { -1 }
                            val json = """{"peak":${DeskSession.two(m.peak)},"model":"${WAKE_MODELS[m.model].removeSuffix(".onnx")}","rms":${m.rms},"routed":$routed}"""
                            main.post { Desk.event?.invoke("desk-wakenear", json) }
                        }
                        if (hit >= 0) {
                            near.reset()
                            detecting = false // paused until the session is over
                            wakeAt = SystemClock.elapsedRealtime(); wakeScore = hitScore // the firing model's own score
                            wakeModel = WAKE_MODELS[hit].removeSuffix(".onnx"); loss.wake(wakeAt)
                            wakeAudioHead = wakeAudioRing.toList(); wakeAudioTail.clear(); wakeAudioAt = SystemClock.elapsedRealtime() // the wake frame itself is the first of the tail
                            wakeAudioMeta = Triple(wakeModel, hitScore, java.time.Instant.now().toString())
                            talk.carry(pre.toList()) // this frame and the ones after it follow through onMicFrame
                            main.post { if (talkAllowed(Mode.docked, testing, stopping) && relay.epoch == e) session.onWake() }
                        }
                    } else if (cutWatch) { // a reply is being thought of or spoken: the same model, on the call-mode mic
                        var hit = -1
                        val score = synchronized(wake) { if (stopping) 0f else { if (resetWake) { resetWake = false; wake.reset() }; wake.feed(frame, Wake.CUT_AT).also { hit = wake.fired } } }
                        if (score > cutPeak) cutPeak = score
                        if (cutHush > 0) cutHush-- else if (hit >= 0) {
                            cutHush = CUT_HUSH_FRAMES // the session decides whether it is a cut
                            val at = SystemClock.elapsedRealtime()
                            main.post { if (talkAllowed(Mode.docked, testing, stopping) && relay.epoch == e) wakeOver(score, at) }
                        }
                    }
                    talk.onMicFrame(frame, onBt || movedToBt)
                    wakeAudio(frame)
                    pre.addLast(frame.copyOf() to (onBt || movedToBt)); if (pre.size > PRE_FRAMES) pre.removeFirst()
                    }) break // a newer reader has taken over
                }
            } catch (e: Exception) {
                Log.e(TAG, "microphone stopped", e)
            } finally {
                if (this.rec === rec) { this.rec = null; aecOn = false }
                me.hold.detach()
                mic?.close()
                val retry = relay.ended(me)
                main.post { readerExited(me, retry) }
            }
        }, "desk-mic")
        me.thread.start()
    }

    // Mic thread. Keeps the last 2 s; after a wake, 1 s more, then the 3 s go to Hub on another thread. Any error drops the clip.
    private fun wakeAudio(frame: ShortArray) {
        val head = wakeAudioHead
        if (head != null) {
            wakeAudioTail.add(frame.copyOf())
            if (wakeAudioTail.size >= WAKE_AUDIO_TAIL_FRAMES) {
                val pcm = ShortArray((head.size + wakeAudioTail.size) * Wake.FRAME)
                var o = 0
                for (f in head + wakeAudioTail) { f.copyInto(pcm, o); o += f.size }
                val m = wakeAudioMeta
                wakeAudioHead = null; wakeAudioTail.clear(); wakeAudioMeta = null
                if (m != null && SystemClock.elapsedRealtime() - wakeAudioAt < WAKE_AUDIO_MAX_MS) Thread({
                    try {
                        val body = JSONObject().put("wavBase64", java.util.Base64.getEncoder().encodeToString(Wav.encode(pcm, Wake.SAMPLE_RATE)))
                            .put("model", m.first).put("score", m.second.toDouble()).put("at", m.third)
                        val req = Request.Builder().url("${TalkSocket.HUB}/api/desk/wakeaudio").header("Origin", TalkSocket.HUB).header("Sec-Fetch-Site", "same-origin")
                            .post(body.toString().toRequestBody("application/json".toMediaType())).build()
                        wakeAudioHttp.newCall(req).execute().use { }
                    } catch (_: Exception) {}
                }, "wake-audio").start()
            }
        }
        wakeAudioRing.addLast(frame.copyOf()); if (wakeAudioRing.size > WAKE_AUDIO_RING_FRAMES) wakeAudioRing.removeFirst()
    }

    // A mic reader has ended, for any reason; it released its own record. If it is still the current one, the owner field is cleared,
    // and if nobody asked it to stop (a read error, the microphone taken away), capture starts again after 1 s with a new reader.
    // retry: r was a replacement that never read and the old reader still feeds: it stays, and the replacement is tried again.
    private fun readerExited(r: Reader, retry: Boolean) {
        if (reader !== r) return // stopMic already let it go, or a newer reader runs
        reader = null
        val old = relay.live()
        if (retry && old != null && !r.bt) {
            Log.w(TAG, "mic reopen failed (try ${r.tries + 1}): the old recorder feeds on")
            reader = old
            main.postDelayed({ if (reader === old && micWanted && !session.muted && !stopping) reopenMic(r.tries + 1) }, MIC_RETRY_MS)
            return
        }
        if (retry && old != null) { reader = old; return btDrop("mic stopped") } // the Bluetooth mic did not open: back to the phone mic, the old one feeds meanwhile
        if (r.bt) btDrop("mic stopped") // a read or open error on the Bluetooth mic (speaker off, out of range): the restart below opens the phone mic
        if (micWanted && !session.muted && !stopping) main.postDelayed(restartMic, MIC_RETRY_MS)
    }
    private val restartMic = Runnable { if (reader == null && micWanted && !session.muted && !stopping) { resetWake = true; startMic() } }

    // The current reader is told to stop through its own token and let go at once. If it is slow to end (the join times out),
    // it still ends by itself and sends no more frames; it is never counted as the current reader again.
    private fun stopMic() {
        micWanted = false
        main.removeCallbacks(restartMic)
        reader = null
        for (r in relay.stopAll()) joinReader(r) // every reader still open, also one retired by a takeover and still closing
    }
    private fun joinReader(r: Reader) { r.thread.join(500); if (r.thread.isAlive) Log.e(TAG, "mic reader did not end in 500 ms after its recorder was stopped: it may still hold the mic") }

    // The mic test takes the microphone and call mode. Teach Jarvis (call = false) takes the microphone only: the phone stays in normal mode,
    // as it is while the wake word listens. false = a talk session is open. Main thread only.
    fun testHold(on: Boolean, call: Boolean = true): Boolean {
        if (on) {
            if (!session.idle) return false
            testing = true; testCall = call; detecting = false; stopMic()
            if (call) callMode(true)
            return true
        }
        if (!testing) return true
        testing = false
        if (testCall) callMode(false)
        testCall = false
        if (!session.muted && !stopping) { detecting = true; resetWake = true; startMic() }
        return true
    }

    private fun asset(name: String): ByteArray = assets.open(name).use { it.readBytes() }
    private fun prefs() = getSharedPreferences("desk", Context.MODE_PRIVATE)

    private fun note(): Notification {
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val wake = if (lastWakeMs >= 0) " · wake to face $lastWakeMs ms" else ""
        return Notification.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle(if (session.muted) "Brixo: microphone off" else if (!Mode.docked) "Brixo: in your hand (wake word off)" else "Brixo is listening for \"Brixo\"")
            .setContentText("build ${BuildConfig.STAMP}$wake")
            .setContentIntent(open).setOngoing(true).build()
    }

    companion object {
        const val TAG = TalkSocket.TAG
        const val WAKE_AUDIO_RING_FRAMES = 25 // 2 s of 80 ms frames
        const val WAKE_AUDIO_TAIL_FRAMES = 12 // 1 s after the wake frame
        const val WAKE_AUDIO_MAX_MS = 2500L   // the 1 s tail arriving later than this means a gap in the mic
        const val PRE_FRAMES = 2          // 160 ms before the wake frame go to Hub too: his first word can start before the score crosses
        const val GAP_WINDOW_MS = 3000L   // micGapMs and lostMs look at the first 3 s after a wake (the call-mode mic reopen happens in it)
        val WAKE_MODELS = listOf("hey_jarvis_v0.1.onnx", "jarvis_v1.onnx", "brixo_v2.onnx") // "hey Jarvis", bare "Jarvis", bare "Brixo" (the rename); the last two trained in desk-app/tools/wake
        // Thresholds per model, in this order: Wake.IDLE_AT and Wake.CUT_AT.
        private const val CHANNEL = "desk"
        private const val NOTE_ID = 1
        private const val MUTED = "muted"
        private const val QUIET = "quiet"
        private const val TIMER = "timerEndsAt"
        private const val COOK_ALARMS = "cookAlarms"
        private const val COOK_ROUND_SLOW_MS = 30_000L // after the first rounds a ringing cook alarm repeats this slowly
        private const val COOK_RING_MAX_MS = 600_000L  // and gives up after ten minutes
        private const val TIMER_CHIMES = 4
        private const val ALARM_ROUNDS = 3
        private const val ALARM_ROUND_GAP_MS = 8000L
        private const val ALARM_LOCK_TAIL_MS = 60_000L
        private const val TIMER_CHIME_GAP_MS = 600L
        private const val TIMES_UP = """{"kind":"timer","state":"ok","heading":"Time's up","lines":[],"sticky":true,"mood":"surprised"}"""
        private const val MIC_RETRY_MS = 1000L
        private const val REOPEN_TRIES = 3 // failed opens beside the old recorder before it is closed first
        private const val CUT_HUSH_FRAMES = 12 // about 1 s: a wake word over his voice is reported once, not once per frame

        fun start(c: Context): Boolean {
            Server.load(c)
            if (!wakeMayStart(BuildConfig.BRIXO_PAIRING_PREVIEW, Server.pairing)) return false
            c.startForegroundService(Intent(c, WakeService::class.java))
            return true
        }

        // The mic test and Teach need the service. It is not running after a fresh pairing, a crash or a force stop: start it, then go on by itself
        // once it is up and the screen is showing. false = it did not come up in time.
        fun startThen(a: ComponentActivity, done: (Boolean) -> Unit) {
            val until = SystemClock.elapsedRealtime() + START_WAIT_MS
            val asked = try { start(a) } catch (e: Exception) { Log.e(TAG, "could not start", e); false }
            if (!asked) return done(false)
            val h = Handler(Looper.getMainLooper())
            h.postDelayed(object : Runnable {
                override fun run() {
                    if (a.isFinishing || a.isDestroyed) return
                    if (Desk.service != null && a.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) return done(true)
                    if (SystemClock.elapsedRealtime() >= until) return done(false)
                    h.postDelayed(this, 100)
                }
            }, 100)
        }
        private const val START_WAIT_MS = 5000L
    }
}

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, intent: Intent) {
        val boot = intent.action == Intent.ACTION_BOOT_COMPLETED
        if (!boot && intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        try { AlertService.start(c) } catch (e: Exception) { Log.e(WakeService.TAG, "could not start phone alerts", e) }
        if (boot) try { WakeService.start(c) } catch (e: Exception) { Log.e(WakeService.TAG, "could not start on boot", e) }
    }
}
