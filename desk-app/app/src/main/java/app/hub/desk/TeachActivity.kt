package app.hub.desk

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.media.AudioManager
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
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.ComponentActivity
import okhttp3.Call
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

// "Teach Brixo" (Life Hub settings, or long-press the Hub Desk icon): the owner or someone else picks who is speaking, says the wake word (TeachPlan.WORD) 40 times, reads aloud for 60 s,
// says "hey Brixo" 10 times, says the name and a question in one breath 10 times, then reads out 20 short commands.
// Every clip is recorded through the wake word's own microphone call (openWakeMic, phone in normal mode, no gain) and sent to Hub at once
// (one folder per run in Hub's data), where another session retrains the wake model on their voices. Nothing is kept on the phone.
// Plan: docs/superpowers/plans/2026-11-17-desk-teach-plan.md. Plain widgets: function over looks.
// Rule for every exit: the microphone goes back to the wake word (testHold(false)).
class TeachActivity : ComponentActivity() {
    private class Stop(val text: String) : Exception(text)       // a run that ends with a message for the screen
    private class Cancelled : Exception()                         // Cancel, Back or Home

    private val worker = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private val http = OkHttpClient.Builder().addInterceptor(Server.bearer).connectTimeout(3, TimeUnit.SECONDS).callTimeout(30, TimeUnit.SECONDS).build()
    private val cancelled = AtomicBoolean(false)
    @Volatile private var call: Call? = null
    @Volatile private var running = false
    @Volatile private var sent = 0
    @Volatile private var nextNow = false // step 5: "Next" was tapped, the command clip ends now
    private lateinit var content: LinearLayout
    private lateinit var cue: LinearLayout
    private lateinit var cueTop: TextView
    private lateinit var cueMid: TextView
    private lateinit var cueSub: TextView // step 4 only: "in one breath"
    private lateinit var cueLow: TextView
    private lateinit var cueEx: TextView  // step 4 only: one example to say
    private lateinit var cueNext: Button  // step 5 only: ends the clip now
    private lateinit var clock: TextView
    private var asked = false
    private val idleOut = Runnable { if (!running) finish() } // an idle or done screen is never the resting state

    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        if (!Server.ready()) { startActivity(pairingIntent(this)); finish(); return }
        content = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(20), dp(20), dp(20), dp(20)) }
        cueTop = big("", 40f); cueMid = big("", 64f).apply { setTypeface(typeface, Typeface.BOLD) }; cueSub = big("in one breath", 24f); cueLow = big("", 40f); cueEx = big("", 24f)
        cueNext = Button(this).apply { text = "Next"; textSize = 20f; minHeight = dp(56); setOnClickListener { nextNow = true } }
        val cueCancel = Button(this).apply { text = "Cancel"; textSize = 16f; minHeight = dp(56); setOnClickListener { cancelRun() } }
        cue = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER; setBackgroundColor(0xFF2FD4B0.toInt()); visibility = View.GONE
            setPadding(dp(20), 0, dp(20), 0)
            addView(cueTop); addView(cueMid); addView(cueSub); addView(cueLow); addView(cueEx)
            addView(cueNext, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { topMargin = dp(24) })
            addView(cueCancel, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { topMargin = dp(24) })
        }
        clock = TextView(this).apply { setTextSize(TypedValue.COMPLEX_UNIT_DIP, 48f); setTextColor(Color.WHITE); setBackgroundColor(Color.BLACK); gravity = Gravity.CENTER; setPadding(0, dp(8), 0, dp(8)); visibility = View.GONE }
        setContentView(FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
            addView(ScrollView(this@TeachActivity).apply { addView(content, MATCH_PARENT, WRAP_CONTENT) }, MATCH_PARENT, MATCH_PARENT)
            addView(clock, FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT, Gravity.TOP))
            addView(cue, MATCH_PARENT, MATCH_PARENT)
        })
        idle(cutShort.also { cutShort = null })
    }

    override fun dispatchTouchEvent(ev: MotionEvent): Boolean { if (!running) armIdleOut(); return super.dispatchTouchEvent(ev) }
    private fun armIdleOut() { main.removeCallbacks(idleOut); main.postDelayed(idleOut, IDLE_OUT_MS) }

    // ---- screens ----

    private fun idle(status: String? = null) {
        running = false
        screen {
            add(text("Teach ${TeachPlan.WORD}", 26f))
            if (status != null) add(text(status, 18f).apply { setTextColor(0xFFFFC857.toInt()) })
            add(text(INTRO, 18f))
            add(button("Me", 24f) { start("me") }.apply { minHeight = dp(72) })
            add(button("Someone else", 24f) { start("other") }.apply { minHeight = dp(72) })
            add(stamp())
        }
        armIdleOut()
    }

    private fun stepOf(k: TeachPlan.Kind) = "Step ${k.ordinal + 1} of ${TeachPlan.Kind.values().size}"

    private fun what(k: TeachPlan.Kind) = when (k) {
        TeachPlan.Kind.JARVIS -> "say \"${TeachPlan.WORD}\""; TeachPlan.Kind.TALK -> "read aloud"; TeachPlan.Kind.HEY -> "say \"hey ${TeachPlan.WORD}\""; TeachPlan.Kind.RUNON -> "name + question"; TeachPlan.Kind.CMD -> "read these out"
    }

    private fun intro(step: TeachPlan.Step) = screen {
        add(text(stepOf(step.kind), 22f))
        add(text(when (step.kind) {
            TeachPlan.Kind.JARVIS -> "Say \"${TeachPlan.WORD}\""; TeachPlan.Kind.TALK -> "Read aloud for 60 seconds"; TeachPlan.Kind.HEY -> "Say \"hey ${TeachPlan.WORD}\""; TeachPlan.Kind.RUNON -> "Name and question"; TeachPlan.Kind.CMD -> "Read these out"
        }, 34f))
        add(text(when (step.kind) {
            TeachPlan.Kind.JARVIS -> "40 times. Each time: a beep, then the screen turns teal. Say it once while it is teal."
            TeachPlan.Kind.TALK -> "A text comes up after the beep. Read it, or anything else, in your normal voice. Do not say his name."
            TeachPlan.Kind.HEY -> "10 times, the same way: a beep, then teal."
            TeachPlan.Kind.RUNON -> "Say '${TeachPlan.WORD}' or 'hey ${TeachPlan.WORD}' and a question, no pause. Like 'hey ${TeachPlan.WORD} what's the weather'."
            TeachPlan.Kind.CMD -> "${step.of} short commands, one on each teal screen. Read each one out. The screen moves on when you stop, or tap Next."
        }, 20f))
        add(cancelButton()); add(stamp())
    }

    private fun between(step: TeachPlan.Step, note: String) = screen {
        add(text("${stepOf(step.kind)}: ${what(step.kind)}", 22f))
        if (step.counter.isNotEmpty()) add(text(step.counter, 56f))
        if (note.isNotEmpty()) add(text(note, 26f))
        add(text(if (step.kind == TeachPlan.Kind.TALK) "Starts after the beep." else "Wait for the teal screen.", 18f))
        add(cancelButton()); add(stamp())
    }

    private fun showCue(step: TeachPlan.Step) {
        val runOn = step.kind == TeachPlan.Kind.RUNON
        val cmd = step.text
        cueTop.text = when { cmd != null -> "READ THIS OUT"; runOn -> "SAY, NO PAUSE"; else -> "SAY" }
        cueTop.setTextSize(TypedValue.COMPLEX_UNIT_DIP, if (cmd != null) 28f else 40f)
        val W = TeachPlan.WORD.uppercase(); cueMid.text = cmd ?: when (step.kind) { TeachPlan.Kind.HEY -> "HEY\n$W"; TeachPlan.Kind.RUNON -> "$W +\nA QUESTION"; else -> W }
        cueMid.setTextSize(TypedValue.COMPLEX_UNIT_DIP, when { cmd != null -> 40f; runOn -> 48f; else -> 64f })
        cueNext.visibility = if (cmd != null) View.VISIBLE else View.GONE
        cueLow.text = step.counter
        cueEx.text = if (runOn) EXAMPLES[(step.n - 1) % EXAMPLES.size] else ""
        cueSub.visibility = if (runOn) View.VISIBLE else View.GONE
        cueEx.visibility = if (runOn) View.VISIBLE else View.GONE
        cue.visibility = View.VISIBLE
    }

    private fun reading() {
        screen {
            add(View(this@TeachActivity).apply { minimumHeight = dp(72) }) // room for the clock bar
            add(text("Read this aloud. At the end, start again from the top.", 18f))
            add(text(PASSAGE, 28f))
            add(cancelButton()); add(stamp())
        }
        clock.text = "60 s"; clock.visibility = View.VISIBLE
    }

    private fun again(step: TeachPlan.Step, level: ClipLevel.Level): String = when {
        step.kind == TeachPlan.Kind.TALK && level == ClipLevel.Level.LOUD -> "Too loud. Read it again, a little softer."
        step.kind == TeachPlan.Kind.TALK -> "I did not hear you. Read it again."
        level == ClipLevel.Level.LOUD -> "Too loud. Say it again, a little softer."
        else -> "I did not hear that. Say it again."
    }

    @Volatile private var total = TeachPlan.TOTAL // this run's clip count: the other speaker's run is shorter

    private fun finished() {
        running = false
        screen {
            add(text("Done: $total clips sent", 30f))
            add(text(if (Mode.docked) "Brixo is listening again." else "Done. Brixo listens again when you dock him.", 20f))
            add(text("Your Hub keeps these recordings. They do not change the wake word in this app.", 18f))
            add(button("Back to Brixo", 20f) { startActivity(Intent(this@TeachActivity, MainActivity::class.java)); finish() })
            add(stamp())
        }
        armIdleOut()
    }

    // ---- start: checks on the main thread, then the run on the worker ----

    private fun start(speaker: String) {
        if (running) return
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            asked = true
            idle("The microphone is not allowed. Allow it, then tap your name again.")
            requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 1); return
        }
        val service = Desk.service
        if (service == null) {
            screen { add(text("Starting Brixo…", 22f)); add(stamp()) }
            return WakeService.startThen(this) { up -> if (up) start(speaker) else idle("Brixo did not start listening. Open Brixo once, then come back and tap your name.") }
        }
        if (service.timerRunning) return idle("A timer is running and its alarm would be recorded. Wait for it to end, then tap your name.")
        main.removeCallbacks(idleOut)
        running = true; cancelled.set(false); sent = 0
        screen { add(text("Checking Hub…", 22f)); add(cancelButton()); add(stamp()) }
        worker.execute { run(speaker) }
    }

    override fun onRequestPermissionsResult(code: Int, permissions: Array<String>, results: IntArray) {
        super.onRequestPermissionsResult(code, permissions, results)
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED && asked)
            idle("The microphone is still off. Open Settings > Apps > Brixo > Permissions, allow the microphone, then come back.")
    }

    // ---- the run (worker thread) ----

    private fun run(speaker: String) {
        var done = false
        var error: String? = null
        var mic: OpenMic? = null
        try {
            val run = post("start", JSONObject().put("build", BuildConfig.STAMP).put("speaker", speaker)).getString("run")
            // the wake word stops listening; the phone stays in normal mode (call = false), as it is while he listens
            if (!onMain { Desk.service?.testHold(true, call = false) == true }) throw Stop("Brixo is busy talking. Wait until he has finished, then tap your name.")
            ui { window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); screen { add(text("Getting the microphone ready…", 22f)); add(cancelButton()); add(stamp()) } }
            val m = try { openWakeMic(this) } catch (e: Exception) { Log.e(TalkSocket.TAG, "teach: the microphone did not open", e); throw Stop("The microphone did not start. Tap your name to try again.") }
            mic = m
            skip(m, TeachPlan.SETTLE_FRAMES)
            val applied = try { appliedJson(this, m, MicSetup.DEFAULT) } catch (_: Exception) { JSONObject() }
            if (applied.optInt("mode", AudioManager.MODE_NORMAL) != AudioManager.MODE_NORMAL) throw Stop("The phone is in a call. End the call, then tap your name.")
            val state = TeachRun(speaker)
            total = state.steps.size
            var note = ""
            while (!state.done) {
                val step = state.step!!
                // One mic stays open for the whole run and is read all the time (a pause is frames thrown away), like the wake word's reader.
                if (step.shown == 1 && state.retakes == 0) { ui { intro(step) }; skip(m, TeachPlan.INTRO_FRAMES) }
                else { val n = note; ui { between(step, n) }; skip(m, if (n.isEmpty()) TeachPlan.GAP_FRAMES else TeachPlan.AGAIN_FRAMES) }
                main.post { Desk.service?.beep() }
                skip(m, TeachPlan.BEEP_SKIP_FRAMES) // the beep is never in a clip
                val talk = step.kind == TeachPlan.Kind.TALK
                ui { if (talk) reading() else showCue(step) }
                var shown = -1
                // whole frames are read; a run-on keeps its first 3.5 s (step.samples); a command is as long as it took to say
                val pcm = if (step.kind == TeachPlan.Kind.CMD) recordCmd(m) else record(m, step.frames) { i ->
                    if (talk) { val left = TeachPlan.secondsLeft(step.frames, i); if (left != shown) { shown = left; ui { clock.text = "$left s" } } }
                }.copyOf(step.samples)
                ui { cue.visibility = View.GONE; clock.visibility = View.GONE }
                val level = ClipLevel.check(pcm)
                if (level == ClipLevel.Level.QUIET && ClipLevel.peak(pcm) == 0) throw Stop("The microphone gave only silence. Another app may be using it. Close that app, then tap your name.")
                if (!state.keep(level)) { note = again(step, level); continue }
                note = ""
                ui { screen { add(text("Saving… (a few seconds)", 22f)); add(cancelButton()); add(stamp()) } }
                val routed = try { m.rec.routedDevice?.type ?: -1 } catch (_: Exception) { -1 }
                post("$run/clip", JSONObject().put("name", step.name).putOpt("text", step.text).put("wavBase64", java.util.Base64.getEncoder().encodeToString(Wav.encode(pcm, Wake.SAMPLE_RATE)))
                    .put("level", level.name.lowercase()).put("retakes", state.retakes).put("routed", routed))
                state.sent(); sent = state.index
            }
            post("$run/finish", JSONObject().put("mic", applied))
            done = true
        } catch (e: Stop) { error = e.text
        } catch (e: Cancelled) { error = CLOSED
        } catch (e: Exception) { Log.e(TalkSocket.TAG, "teach failed", e); error = if (cancelled.get()) CLOSED else WRONG
        } finally {
            try { mic?.close() } catch (_: Exception) {}
            main.post { Desk.service?.testHold(false); window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) } // the wake word listens again on every exit
            ui { cue.visibility = View.GONE; clock.visibility = View.GONE; if (done) finished() else idle(error) }
        }
    }

    // One whole 80 ms frame, read as the wake word's reader reads it (WakeService.startMic): blocking, a short read is topped up.
    private fun readFrame(mic: OpenMic, frame: ShortArray) {
        var n = 0
        while (n < frame.size) {
            if (cancelled.get()) throw Cancelled()
            val r = mic.rec.read(frame, n, frame.size - n)
            if (r <= 0) { Log.e(TalkSocket.TAG, "teach: microphone read failed: $r"); throw Stop("The microphone stopped. Tap your name to run it again.") }
            n += r
        }
    }
    private fun skip(mic: OpenMic, frames: Int) { val f = ShortArray(Wake.FRAME); repeat(frames) { readFrame(mic, f) } }
    private fun record(mic: OpenMic, frames: Int, tick: (Int) -> Unit): ShortArray {
        val out = ShortArray(frames * Wake.FRAME); val f = ShortArray(Wake.FRAME)
        for (i in 0 until frames) { readFrame(mic, f); f.copyInto(out, i * Wake.FRAME); tick(i) }
        return out
    }
    // Step 5: one command, 1 s to 5 s. CmdEnd says when it ends: 1 s after he stops, at 5 s, or on "Next".
    private fun recordCmd(mic: OpenMic): ShortArray {
        val out = ShortArray(TeachPlan.CMD_MAX_FRAMES * Wake.FRAME); val f = ShortArray(Wake.FRAME); val levels = ArrayList<Double>()
        nextNow = false
        while (!CmdEnd.done(levels, nextNow)) { readFrame(mic, f); f.copyInto(out, levels.size * Wake.FRAME); levels.add(ClipLevel.rms(f)) }
        return out.copyOf(minOf(levels.size * Wake.FRAME, TeachPlan.CMD_MAX_SAMPLES))
    }
    private fun pause(ms: Long) { var left = ms; while (left > 0) { if (cancelled.get()) throw Cancelled(); Thread.sleep(100); left -= 100 } }

    // ---- Hub: the only place the audio goes. A failed request is tried POST_TRIES times, and the screen says so. ----

    private fun post(path: String, body: JSONObject): JSONObject {
        val req = Request.Builder().url("$HUB/api/desk/wakeclips/$path").header("Origin", HUB).header("Sec-Fetch-Site", "same-origin").post(body.toString().toRequestBody("application/json".toMediaType())).build()
        var tries = 0
        while (true) {
            if (cancelled.get()) throw Cancelled()
            tries++
            val c = http.newCall(req); call = c
            try {
                c.execute().use { r ->
                    val text = r.body?.string() ?: ""
                    if (r.isSuccessful) return JSONObject(text)
                    if (r.code !in 500..599) throw Stop(when (r.code) {
                        403 -> "Hub refused this phone. Nothing more was recorded."
                        404, 409 -> "Hub lost this run. Tap your name to run it again."
                        else -> WRONG
                    })
                }
            } catch (e: IOException) { if (cancelled.get()) throw Cancelled() }
            if (tries >= TeachPlan.POST_TRIES) throw Stop(if (sent == 0) "Hub is not reachable. Nothing was sent. Tap your name to try again." else "Hub is not reachable. $sent of $total clips were sent. Tap your name to run it again from the beginning.")
            val next = tries + 1
            ui { screen { add(text("Hub is not reachable.", 26f)); add(text("Trying again ($next of ${TeachPlan.POST_TRIES})…", 22f)); add(cancelButton()); add(stamp()) } }
            pause(TeachPlan.RETRY_MS[tries - 1])
        }
    }

    // ---- leaving: the wake word always listens again ----

    private fun cancelRun() { cancelled.set(true); call?.cancel() }

    override fun onPause() {
        main.removeCallbacks(idleOut)
        if (running) { cutShort = CLOSED; cancelRun() }
        try { worker.submit {}.get(2, TimeUnit.SECONDS) } catch (e: Exception) { Log.e(TalkSocket.TAG, "teach still stopping", e) }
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

    // ---- widgets (the mic test's one-liners) ----

    private fun ui(f: () -> Unit) { if (!isFinishing && !isDestroyed) runOnUiThread(f) }
    private fun <T> onMain(f: () -> T): T {
        val done = CountDownLatch(1); var out: Any? = null
        main.post { if (!cancelled.get()) out = f(); done.countDown() } // a run already cancelled never takes the mic
        while (!done.await(100, TimeUnit.MILLISECONDS)) if (cancelled.get()) throw Cancelled()
        @Suppress("UNCHECKED_CAST") return (out ?: throw Cancelled()) as T
    }
    private fun screen(build: Screen.() -> Unit) { content.removeAllViews(); cue.visibility = View.GONE; clock.visibility = View.GONE; Screen(content).build() }
    private class Screen(val col: LinearLayout) { fun add(v: View) = col.addView(v) }
    private fun text(s: String, size: Float) = TextView(this).apply { text = s; textSize = size; setTextColor(Color.WHITE); setPadding(0, dp(6), 0, dp(6)) }
    private fun big(s: String, size: Float) = TextView(this).apply { text = s; setTextSize(TypedValue.COMPLEX_UNIT_DIP, size); setTextColor(Color.BLACK); gravity = Gravity.CENTER }
    private fun button(s: String, size: Float, f: () -> Unit) = Button(this).apply { text = s; textSize = size; minHeight = dp(56); setOnClickListener { f() } }
    private fun cancelButton() = button("Cancel", 16f) { cancelRun() }
    private fun stamp() = text("build ${BuildConfig.STAMP}", 12f).apply { setTextColor(0xFF888888.toInt()) }
    private fun dp(v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt()

    companion object {
        private val HUB: String get() = TalkSocket.HUB
        private const val IDLE_OUT_MS = 120_000L
        private val CLOSED: String get() = "Teach Brixo was closed before it finished. $LISTENS Tap your name to run it again from the beginning."
        private val WRONG: String get() = "Something went wrong. $LISTENS Tap your name to run it again."
        private val LISTENS: String get() = if (Mode.docked) "Brixo is listening again." else "Brixo listens again when you dock him."
        private const val INTRO = "Teach Brixo your voice, so he hears 'Brixo' from you. 5 steps, about 10 minutes: say 'Brixo' 40 times, read aloud for 60 s, say 'hey Brixo' 10 times, then his name and a question 10 times, then read 20 short commands. Keep the room quiet: nobody else talks while this runs. Each person does their own run. Run it again any time: each run is kept separately.\n\nWho is recording?"
        // Step 4, one under the counter per clip: both forms of the name, a different question each time.
        private val EXAMPLES = listOf(
            "hey Brixo what's the weather", "Brixo set a timer for ten minutes", "hey Brixo add milk to the list", "Brixo what time is it", "hey Brixo turn the lights off",
            "Brixo how many calories left", "hey Brixo play some music", "Brixo what's on today", "hey Brixo tell me a joke", "Brixo is it going to rain",
        )
        // Read for the false-wake check: his normal speech with words that sound near the name, and never the name itself.
        private const val PASSAGE = "On Tuesday morning Travis drove to the garden centre for six glass jars and a bag of soil. The service at the till was slow, so he read the paper while he waited. A nervous dog barked by the gate. Back home he put the jars on a shelf in the garage, next to the jam from last year's harvest. A neighbour rang at noon. She was starving after a long walk. They carved the bread, opened a jar of chutney and talked about the journey to Jarrow in March. By seven the house was quiet, and he charged the drill for the morning."
        private var cutShort: String? = null // set when a run was cut by leaving the screen; shown on return
    }
}
