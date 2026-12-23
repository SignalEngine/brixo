package app.hub.desk

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.media.AudioDeviceInfo
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioTimestamp
import android.media.AudioTrack
import android.media.PlaybackParams
import android.os.SystemClock
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.WindowManager
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import okhttp3.Call
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

// "Test my mic" (Life Hub settings, or long-press the Hub Desk icon). Records the phone's call mic and any USB mic, Hub grades them, and Brixo switches to the
// winner only when Hub's rule allows. Plain widgets: function over looks.
// Rule for every exit: the microphone goes back to the talk path (testHold(false)). The saved setup changes only after a successful run.
class MicTestActivity : ComponentActivity() {
    private class Stop(val text: String) : Exception(text)       // a run that ends with a message for the screen
    private class Cancelled : Exception()                         // Cancel, Back, Home or a time-out

    private val worker = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private val http = OkHttpClient.Builder().addInterceptor(Server.bearer).connectTimeout(3, TimeUnit.SECONDS).callTimeout(90, TimeUnit.SECONDS).build()
    private val cancelled = AtomicBoolean(false)
    @Volatile private var call: Call? = null
    @Volatile private var running = false
    private lateinit var content: LinearLayout
    private lateinit var cue: LinearLayout
    private lateinit var cueTop: TextView
    private lateinit var cueMid: TextView
    private lateinit var cueLow: TextView
    private var tap: CountDownLatch? = null
    private var setups: List<MicSetup> = emptyList()
    private var asked = false
    private val idleOut = Runnable { if (!running) finish() } // an idle or results screen is never the resting state

    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        if (!Server.ready()) { startActivity(pairingIntent(this)); finish(); return }
        content = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(20), dp(20), dp(20), dp(20)) }
        cueTop = big("", 40f); cueMid = big("", 110f).apply { setTypeface(typeface, android.graphics.Typeface.BOLD) }; cueLow = big("", 40f)
        cue = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER; setBackgroundColor(0xFF2FD4B0.toInt()); visibility = View.GONE; addView(cueTop); addView(cueMid); addView(cueLow) }
        setContentView(FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
            addView(ScrollView(this@MicTestActivity).apply { addView(content, MATCH_PARENT, WRAP_CONTENT) }, MATCH_PARENT, MATCH_PARENT)
            addView(cue, MATCH_PARENT, MATCH_PARENT)
        })
        // Back goes to the face, from every screen of the check
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() { if (running) cancelRun(); toFace() }
        })
        idle(cutShort.also { cutShort = null })
    }

    override fun dispatchTouchEvent(ev: MotionEvent): Boolean { if (!running) armIdleOut(); return super.dispatchTouchEvent(ev) }
    private fun armIdleOut() { main.removeCallbacks(idleOut); main.postDelayed(idleOut, IDLE_OUT_MS) }

    // ---- screens ----

    private fun saved(): MicSetup? = MicSetups.decode(getSharedPreferences(MicSetups.PREFS, MODE_PRIVATE).getString(MicSetups.KEY, null))

    // The setups a run records now: the call mic, then any plugged-in USB mic.
    private fun planned(): List<MicSetup> = MicSetups.list(try { externalMics(this).map(::extMic) } catch (e: Exception) { Log.e(TalkSocket.TAG, "mic test: external mics not listed", e); emptyList() })

    private fun toFace() { startActivity(Intent(this, MainActivity::class.java)); finish() }

    private fun idle(status: String? = null) {
        running = false
        screen {
            val plan = planned(); val usb = plan.filter { it.external }
            val minutes = MicPlan.minutes(plan.size)
            add(text("Test my mic", 26f))
            if (status != null) add(text(status, 18f).apply { setTextColor(0xFFFFC857.toInt()) }) // at the top: under the buttons it was easy to miss
            add(text("Mic check, about $minutes minute${if (minutes == 1) "" else "s"}.", 20f))
            add(text("First read one line aloud. Then say stop once while Brixo talks. Sit where you normally sit.", 16f))
            add(text("Brixo uses: ${saved()?.label ?: (MicSetup.DEFAULT.label + " (the default)")}", 16f))
            add(text(if (usb.isEmpty()) "No USB mic found. To test one, plug it in, then tap Look again." else "USB mics found: ${usb.joinToString("; ") { it.label }}.", 16f))
            add(button("Start", 20f) { start() })
            add(button("Look again for a USB mic", 16f) { idle() })
            add(button("Reset to the default mic", 16f) { reset() }.apply { isEnabled = saved() != null })
            add(stamp())
        }
        armIdleOut()
    }

    private fun reset() {
        getSharedPreferences(MicSetups.PREFS, MODE_PRIVATE).edit().remove(MicSetups.KEY).commit()
        idle("Back on the default mic.")
    }

    // ---- start: checks on the main thread, then the run on the worker ----

    private fun start() {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            asked = true
            idle("The microphone is not allowed. Allow it, then tap Start again. Nothing was changed.")
            requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 1); return
        }
        if (Desk.service == null) {
            screen { add(text("Starting Brixo…", 18f)); add(stamp()) }
            return WakeService.startThen(this) { up -> if (up) start() else idle("Brixo did not start listening. Open Brixo once, then come back and tap Start. Nothing was changed.") }
        }
        main.removeCallbacks(idleOut)
        running = true; cancelled.set(false)
        screen { add(text("Checking Hub…", 18f)); add(stamp()) }
        worker.execute { run() }
    }

    override fun onRequestPermissionsResult(code: Int, permissions: Array<String>, results: IntArray) {
        super.onRequestPermissionsResult(code, permissions, results)
        if (!asked) return
        val allowed = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        if (allowed) { asked = false; start() } // he allowed it because he tapped Start: go on
        else idle("The microphone is still off. Open Settings > Apps > Brixo > Permissions, allow the microphone, then come back. Nothing was changed.")
    }

    // ---- the run (worker thread) ----

    private fun run() {
        var shown: JSONObject? = null
        var had: MicSetup? = null // the saved setup before this run's pick
        var error: String? = null
        try {
            setups = planned()
            val start = JSONObject().put("placement", "in").put("build", BuildConfig.STAMP).put("setups", JSONArray().apply {
                for (s in setups) put(JSONObject().put("id", s.id).put("label", s.label).put("source", s.source.name).put("addr", s.addr ?: JSONObject.NULL))
            })
            val run = post("start", start).getString("run")
            if (!onMain { Desk.service?.testHold(true) == true }) throw Stop("Brixo is busy talking. Wait until it has finished, then tap Start.")
            ui { window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) }
            setups.forEachIndexed { i, s ->
                countdown(if (i == 0) SIT_BACK_MS else MicPlan.GAP_MS, "Part 1 of 2 — read aloud", "Setup ${i + 1} of ${setups.size}: ${s.label}", if (i == 0) "Sit back at your normal spot" else "Get ready")
                upload(run, s, 1, record(s, MicPlan.PART1_MS, false, i))
            }
            screenBetween()
            if (!waitTap()) throw Cancelled()
            setups.forEachIndexed { i, s ->
                countdown(if (i == 0) SIT_BACK_MS else MicPlan.GAP_MS, "Part 2 of 2 — setup ${i + 1} of ${setups.size}: ${s.label}", "", if (i == 0) "Sit back at your normal spot" else "Get ready")
                upload(run, s, 2, record(s, MicPlan.PART2_MS, true, i))
            }
            ui { screen { add(text("Scoring… about 20 seconds.", 18f)); add(ProgressBar(this@MicTestActivity)); add(stamp()) } }
            val result = post("$run/finish", JSONObject())
            if (cancelled.get()) throw Cancelled() // closed while scoring: never change the saved mic (review r2)
            had = saved()
            if (!result.isNull("pick")) {
                val p = setups.first { it.id == result.getString("pick") }
                val e = getSharedPreferences(MicSetups.PREFS, MODE_PRIVATE).edit()
                if (p.id == MicSetup.DEFAULT.id) e.remove(MicSetups.KEY) else e.putString(MicSetups.KEY, MicSetups.encode(p))
                e.commit()
            }
            shown = result
        } catch (e: Stop) { error = e.text
        } catch (e: Cancelled) { error = CLOSED
        } catch (e: Exception) { Log.e(TalkSocket.TAG, "mic test failed", e); error = if (cancelled.get()) CLOSED else "Something went wrong. Your current mic setup is kept."
        } finally {
            main.post { Desk.service?.testHold(false); window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) } // the mic goes back on every exit
            ui { cue.visibility = View.GONE; val r = shown; if (r != null) results(r, had) else idle(error) }
        }
    }

    // Counts down with a note on screen, in 100 ms steps so Cancel is seen at once.
    private fun countdown(ms: Int, title: String, line: String, big: String) {
        ui { screen { add(text(title, 22f)); if (line.isNotEmpty()) add(text(line, 18f)); add(text(big, 40f)); add(cancelButton()); add(stamp()) } }
        var left = ms
        while (left > 0) { if (cancelled.get()) throw Cancelled(); Thread.sleep(100); left -= 100 }
    }

    // One recording. Returns the audio, and what Android applied. part2: Brixo talks and the cue screen runs on the clock.
    private class Clip(val pcm: ShortArray?, val applied: JSONObject, val failed: String?, val ref: ByteArray? = null, val refRate: Int = 0)

    private fun record(s: MicSetup, ms: Int, part2: Boolean, index: Int): Clip {
        val bytes = maxOf(AudioRecord.getMinBufferSize(Wake.SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT), Wake.FRAME * 2 * 4)
        val mic = try { openMic(this, s, bytes, strict = true) } catch (e: Exception) {
            Log.e(TalkSocket.TAG, "mic test: ${s.id} did not open", e)
            if (s.id == MicSetup.DEFAULT.id) throw Stop("The microphone did not start. Your current mic setup is kept.")
            return Clip(null, JSONObject().put("error", (e.message ?: e.javaClass.simpleName).take(80)), "open")
        }
        var track: AudioTrack? = null
        var playAt = 0L; var recAt = 0L // timing check: real elapsed time against sound played and recorded
        val writerStop = AtomicBoolean(false)
        var writer: Thread? = null
        val ref = RefLog(); val stampAt = AudioTimestamp()
        var speedSetFailed = false // then the track plays at another speed and the reference is not what was heard
        try {
            if (part2) {
                val clip = boost(resources.openRawResource(R.raw.mictest_clip).use { it.readBytes() })
                val t = TalkSocket.newVoiceTrack(); track = t
                // The test plays at 1.0: Android time-stretches inside the mixer, so at any other speed the PCM written is not what plays.
                try { t.playbackParams = PlaybackParams().setSpeed(1f).setPitch(1f) } catch (e: Exception) { speedSetFailed = true; Log.e(TalkSocket.TAG, "mic test: speed not set", e) }
                speaker()?.let { t.preferredDevice = it }; t.play(); playAt = SystemClock.elapsedRealtime()
                writer = Thread({ try { var p = 0; while (!writerStop.get()) { val n = minOf(3840, clip.size - p); val before = System.nanoTime(); val took = t.write(clip, p, n); val after = System.nanoTime(); ref.append(clip, p, took); ref.write(before, after); p = if (p + n >= clip.size) 0 else p + n } } catch (_: Exception) {} }, "mictest-clip").also { it.start() }
            }
            val total = Wake.SAMPLE_RATE * ms / 1000
            val out = ShortArray(total); val frame = ShortArray(Wake.FRAME)
            var got = 0; var applied = JSONObject(); var shownCue: MicPlan.Cue? = null
            if (!part2) ui { screen { add(text("Part 1 of 2 — setup ${index + 1} of ${setups.size}: ${s.label}", 18f)); add(text("Read this aloud now", 22f)); add(text(MicPlan.PASSAGE, 24f)); add(progress(ms)); add(cancelButton()); add(stamp()) } }
            else ui { screen { add(text("Part 2 of 2 — setup ${index + 1} of ${setups.size}: ${s.label}", 18f)); centre = text("", 96f); add(centre!!); add(cancelButton()); add(stamp()) } }
            while (got < total) {
                if (cancelled.get()) throw Cancelled()
                val n = mic.rec.read(frame, 0, minOf(frame.size, total - got))
                if (n <= 0) { Log.e(TalkSocket.TAG, "mic test read failed: $n"); return Clip(null, applied, "read") }
                frame.copyInto(out, got, 0, n)
                if (got == 0) {
                    recAt = SystemClock.elapsedRealtime() - n * 1000L / Wake.SAMPLE_RATE
                    applied = try { appliedJson(this, mic, s) } catch (_: Exception) { JSONObject() }
                    track?.let { applied = voiceRoute(it, applied) }
                }
                got += n
                track?.let { t -> // about every 80 ms: both on CLOCK_MONOTONIC (as are the writes' System.nanoTime), to line the reference up with the mic
                    if (t.getTimestamp(stampAt)) ref.trackTs(stampAt.framePosition, stampAt.nanoTime, t.playbackHeadPosition.toLong())
                    if (mic.rec.getTimestamp(stampAt, AudioTimestamp.TIMEBASE_MONOTONIC) == AudioRecord.SUCCESS) ref.micTs(stampAt.framePosition, stampAt.nanoTime, got.toLong())
                }
                val at = got * 1000 / Wake.SAMPLE_RATE
                val c = if (part2) MicPlan.at(got * 1000 / Wake.SAMPLE_RATE) else null
                if (c != null && c != shownCue) { shownCue = c; ui { showCue(c) } }
            }
            val now = SystemClock.elapsedRealtime()
            applied.put("timing", JSONObject().put("recMs", total * 1000L / Wake.SAMPLE_RATE).put("recWallMs", now - recAt)
                .put("playMs", track?.let { it.playbackHeadPosition * 1000L / it.sampleRate } ?: -1).put("playWallMs", if (playAt > 0) now - playAt else -1)
                .apply { track?.let { try { put("speed", it.playbackParams.speed.toDouble()) } catch (e: Exception) { Log.e(TalkSocket.TAG, "mic test: speed not read", e) } } })
            track?.let { applied.put("exact", exactJson(it, mic.rec, ref).apply { if (speedSetFailed) put("speedSetFailed", true) }) }
            track?.let { t -> applied.put("voiceOutEnd", try { t.routedDevice?.type ?: -1 } catch (_: Exception) { -1 }) } // where Brixo's voice really was at the end of the row
            // an external mic must be the one that recorded: never score another mic under its name
            val want = mic.wantType
            if (want != null && (try { mic.rec.routedDevice?.type } catch (_: Exception) { null }) != want) {
                Log.e(TalkSocket.TAG, "mic test: ${s.id} was not the mic that recorded")
                return Clip(null, applied.put("error", "routed elsewhere"), "open")
            }
            return Clip(out, applied, null, track?.let { ref.pcm() }, track?.sampleRate ?: 0)
        } finally {
            writerStop.set(true); writer?.interrupt()
            track?.let { try { it.pause(); it.flush() } catch (_: IllegalStateException) {}; it.release() }
            mic.close()
        }
    }

    // What the offline echo fit needs besides the audio: rates, routes and the two timestamp series.
    private fun exactJson(t: AudioTrack, rec: AudioRecord, ref: RefLog): JSONObject {
        val j = JSONObject(ref.json())
        fun tryPut(key: String, f: () -> Any) { try { j.put(key, f()) } catch (e: Exception) { Log.e(TalkSocket.TAG, "mic test: $key not read", e) } }
        tryPut("trackRate") { t.sampleRate }
        tryPut("nativeOutputRate") { AudioTrack.getNativeOutputSampleRate(AudioManager.STREAM_MUSIC) }
        tryPut("trackRouted") { t.routedDevice?.let { JSONObject().put("type", it.type).put("sampleRates", JSONArray(it.sampleRates.toList())) } ?: JSONObject.NULL }
        tryPut("speed") { t.playbackParams.speed.toDouble() }
        tryPut("micRate") { rec.sampleRate }
        tryPut("micRoutedType") { rec.routedDevice?.type ?: -1 }
        return j
    }

    private fun speaker() = getSystemService(AudioManager::class.java).getDevices(AudioManager.GET_DEVICES_OUTPUTS).let { o -> o.getOrNull(MicSetups.voiceOutIndex(o.map { it.type })) }

    // Where Brixo's voice goes while a setup records (a USB receiver may take it too). With a USB input in use it is put back on the loudspeaker.
    private fun voiceRoute(t: AudioTrack, applied: JSONObject): JSONObject {
        val out = try { t.routedDevice } catch (_: Exception) { null }
        val kind = extKind(out)
        val sp = if (MicSetups.forceSpeaker(kind)) speaker() else null
        if (sp != null) try { t.preferredDevice = sp } catch (_: Exception) {}
        return applied.put("voiceOut", out?.type ?: -1).put("voiceKind", kind ?: "").put("speakerAsked", sp != null)
    }

    @Volatile private var centre: TextView? = null
    private fun showCue(c: MicPlan.Cue) {
        cue.visibility = if (c == MicPlan.Cue.STOP) View.VISIBLE else View.GONE
        if (c == MicPlan.Cue.STOP) { cueTop.text = "SAY"; cueMid.text = "STOP"; cueLow.text = "NOW" }
        centre?.text = when (c) { MicPlan.Cue.QUIET -> "Stay quiet"; MicPlan.Cue.THREE -> "3"; MicPlan.Cue.TWO -> "2"; MicPlan.Cue.ONE -> "1"; MicPlan.Cue.WAIT -> "Wait"; MicPlan.Cue.STOP -> "" }
    }

    private fun upload(run: String, s: MicSetup, part: Int, clip: Clip) {
        val b = JSONObject().put("setup", s.id).put("part", part).put("applied", clip.applied)
        if (clip.failed != null) b.put("failed", clip.failed)
        else {
            b.put("wavBase64", java.util.Base64.getEncoder().encodeToString(Wav.encode(clip.pcm!!, Wake.SAMPLE_RATE)))
            if (part == 2) b.put("cuesMs", JSONArray(MicPlan.CUES_MS))
            if (clip.ref != null && clip.ref.isNotEmpty()) b.put("refBase64", java.util.Base64.getEncoder().encodeToString(clip.ref)).put("refRate", clip.refRate)
        }
        ui { screen { add(text("Saving…", 18f)); add(stamp()) } }
        post("$run/clip", b)
    }

    private fun screenBetween() = ui { screen {
        add(text("Part 2 of 2 — say STOP", 22f))
        add(text("Brixo will talk. Stay quiet until the screen turns teal and says SAY STOP NOW. Then say \"stop\" once, in your normal voice.", 18f))
        add(button("Start part 2", 20f) { tap?.countDown() })
        add(cancelButton()); add(stamp())
    } }

    // Waits for the Start part 2 tap. A cancel or 2 minutes with no tap ends the run.
    private fun waitTap(): Boolean {
        val l = CountDownLatch(1); tap = l
        var left = IDLE_OUT_MS
        while (left > 0) { if (cancelled.get()) return false; if (l.await(100, TimeUnit.MILLISECONDS)) return !cancelled.get(); left -= 100 } // Cancel also counts the latch down, so a true answer is checked against it
        cancelled.set(true); return false
    }

    // ---- Hub ----

    private fun post(path: String, body: JSONObject): JSONObject {
        val url = if (path == "start") "$HUB/api/desk/mictest/start" else "$HUB/api/desk/mictest/$path"
        val req = Request.Builder().url(url).header("Origin", HUB).header("Sec-Fetch-Site", "same-origin").post(body.toString().toRequestBody("application/json".toMediaType())).build()
        val c = http.newCall(req); call = c
        try {
            c.execute().use { r ->
                val text = r.body?.string() ?: ""
                if (r.isSuccessful) return JSONObject(text)
                throw Stop(when (r.code) {
                    403 -> "Hub refused this phone. Your current mic setup is kept."
                    503 -> "Hub cannot score speech right now. Your current mic setup is kept."
                    409 -> "Hub restarted during the test. Start again. Your current mic setup is kept."
                    in 500..599 -> NO_HUB
                    else -> "Something went wrong. Your current mic setup is kept. Tap Start to try again."
                })
            }
        } catch (e: IOException) { if (cancelled.get()) throw Cancelled(); throw Stop(NO_HUB) }
    }

    // ---- results ----

    private fun results(r: JSONObject, had: MicSetup?) { // had: what was saved before this run's pick
        running = false
        val rows = r.getJSONArray("rows")
        val pick = if (r.isNull("pick")) null else r.getString("pick")
        val outcome = MicSetups.outcome((0 until rows.length()).map { rows.getJSONObject(it) }.map { if (it.isNull("failed") && !it.isNull("part2")) it.getJSONObject("part2").getInt("stops") else null })
        screen {
            add(text(when {
                pick != null && pick != MicSetup.DEFAULT.id -> "Brixo now uses: ${setups.firstOrNull { it.id == pick }?.label ?: pick}."
                pick != null -> if (had != null) "Brixo is back on the default mic. It was the best." else "The default mic is the best. Nothing was changed."
                outcome == MicOutcome.NOT_MEASURED -> "I couldn't test the mics just now. Your current mic setup is kept."
                outcome == MicOutcome.NONE_HEARD -> "No mic heard your stop. Your current mic setup is kept."
                else -> "${r.getString("pickWhy")} Your current mic setup is kept."
            }, 20f))
            add(button("Done", 20f) { toFace() })
            add(button("Test again", 16f) { idle() })
            add(stamp())
        }
        armIdleOut()
    }

    // ---- leaving: the mic always goes back ----

    private fun cancelRun() { cancelled.set(true); call?.cancel(); tap?.countDown() }

    override fun onPause() {
        main.removeCallbacks(idleOut)
        if (running) { cutShort = CLOSED; cancelRun() }
        try { worker.submit {}.get(2, TimeUnit.SECONDS) } catch (e: Exception) { Log.e(TalkSocket.TAG, "mic test still stopping", e) }
        Desk.service?.testHold(false)
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        val cut = cutShort
        if (cut != null) { cutShort = null; idle(cut) } else if (!running) armIdleOut()
    }

    override fun onDestroy() {
        cancelRun()
        Desk.service?.testHold(false)
        worker.shutdown()
        super.onDestroy()
    }

    // ---- widgets ----

    private fun ui(f: () -> Unit) { if (!isFinishing && !isDestroyed) runOnUiThread(f) }
    private fun <T> onMain(f: () -> T): T {
        val done = CountDownLatch(1); var out: Any? = null
        main.post { if (!cancelled.get()) out = f(); done.countDown() } // a run already cancelled never takes the mic
        while (!done.await(100, TimeUnit.MILLISECONDS)) if (cancelled.get()) throw Cancelled()
        @Suppress("UNCHECKED_CAST") return (out ?: throw Cancelled()) as T
    }

    private fun screen(build: Screen.() -> Unit) { content.removeAllViews(); cue.visibility = View.GONE; Screen(content).build() }
    private class Screen(val col: LinearLayout) { fun add(v: View) = col.addView(v) }
    private fun text(s: String, size: Float) = TextView(this).apply { text = s; textSize = size; setTextColor(Color.WHITE); setPadding(0, dp(6), 0, dp(6)) }
    private fun big(s: String, size: Float) = TextView(this).apply { text = s; setTextSize(TypedValue.COMPLEX_UNIT_DIP, size); setTextColor(Color.BLACK); gravity = Gravity.CENTER }
    private fun button(s: String, size: Float, f: () -> Unit) = Button(this).apply { text = s; textSize = size; minHeight = dp(56); setOnClickListener { f() } }
    private fun cancelButton() = button("Cancel", 16f) { cancelRun() }
    private fun stamp() = text("build ${BuildConfig.STAMP}", 12f).apply { setTextColor(0xFF888888.toInt()) }
    private fun progress(ms: Int) = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply { max = ms; progress = 0
        val t0 = android.os.SystemClock.elapsedRealtime()
        post(object : Runnable { override fun run() { val d = (android.os.SystemClock.elapsedRealtime() - t0).toInt(); progress = minOf(d, ms); if (d < ms && isAttachedToWindow) postDelayed(this, 200) } }) }
    private fun dp(v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt()

    companion object {
        private val HUB: String get() = TalkSocket.HUB
        private const val CLOSED = "The test was closed before it finished. Your current mic setup is kept. Tap Start to run it again."
        private const val NO_HUB = "Hub not reachable. Your current mic setup is kept."
        private const val SIT_BACK_MS = 6000
        private const val IDLE_OUT_MS = 120_000L
        private var cutShort: String? = null // set when a run was cut by leaving the screen; shown on return
    }
}
