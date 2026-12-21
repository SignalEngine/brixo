package app.hub.desk

import android.Manifest
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Matrix
import android.os.Bundle
import android.os.SystemClock
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.Button
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.lifecycle.ProcessCameraProvider
import java.util.concurrent.Executors

// "Learn a face" (long-press the Hub Desk icon): type a name, look at the phone and turn your head a little; after VIEWS good
// views the prints are saved on the phone (faces.txt) and the robot greets that name. The small picture shows what the model sees,
// in memory only. "Forget" removes a person. MainActivity's camera is off while this screen is open (it pauses).
class EnrolActivity : ComponentActivity() {
    private val worker = Executors.newSingleThreadExecutor()
    private var embed: FaceEmbed? = null
    private var cameras: ProcessCameraProvider? = null
    private var analysis: ImageAnalysis? = null // only this use is ever unbound: never unbindAll, which would take the desk face's camera too
    private lateinit var name: EditText
    private lateinit var status: TextView
    private lateinit var seen: ImageView
    private lateinit var start: Button
    private lateinit var list: LinearLayout
    private var people: List<Person> = emptyList()
    @Volatile private var learning: String? = null // the name being learned, or null
    private val prints = mutableListOf<FloatArray>() // worker thread only
    private var lastMs = 0L

    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        people = FaceBook.load(this)
        val pad = dp(20)
        val col = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(pad, pad, pad, pad); setBackgroundColor(Color.BLACK) }
        col.addView(text("Learn a face", 26f))
        col.addView(text("Type the name. Tap Start, look at the phone and turn your head slowly a little left, right, up and down. Pictures stay in memory; only the numbers are saved, on this phone.", 16f))
        name = EditText(this).apply { hint = "Name"; setText(""); darkInput(); textSize = 20f; contentDescription = "Name" }
        col.addView(name)
        start = Button(this).apply { text = "Start"; textSize = 20f; setOnClickListener { begin() } }
        col.addView(start)
        status = text("", 18f)
        col.addView(status)
        seen = ImageView(this).apply { contentDescription = "What the face model sees"; layoutParams = LinearLayout.LayoutParams(dp(168), dp(168)).apply { gravity = Gravity.CENTER_HORIZONTAL; topMargin = dp(12) } }
        col.addView(seen)
        col.addView(text("Known faces", 22f).apply { setPadding(0, dp(24), 0, 0) })
        list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        col.addView(list)
        setContentView(ScrollView(this).apply { setBackgroundColor(Color.BLACK); addView(col, MATCH_PARENT, WRAP_CONTENT) })
        showPeople()
        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) requestPermissions(arrayOf(Manifest.permission.CAMERA), 1)
    }

    private fun begin() {
        val n = FaceBook.cleanName(name.text.toString())
        if (n.isEmpty()) { status.text = "Type a name first."; return }
        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) { status.text = "Allow the camera first."; requestPermissions(arrayOf(Manifest.permission.CAMERA), 1); return }
        start.isEnabled = false
        status.text = "Look at the phone. 0 of $VIEWS"
        worker.execute { prints.clear(); learning = n }
        if (cameras == null) openCamera()
    }

    private fun openCamera() {
        val future = ProcessCameraProvider.getInstance(this)
        future.addListener({
            try {
                if (!lifecycle.currentState.isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED)) return@addListener // left before the camera opened
                val use = ImageAnalysis.Builder().setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                    .setOutputImageFormat(ImageAnalysis.OUTPUT_IMAGE_FORMAT_RGBA_8888).build().also { it.setAnalyzer(worker, ::frame) }
                val provider = future.get()
                provider.bindToLifecycle(this, CameraSelector.DEFAULT_FRONT_CAMERA, use)
                cameras = provider; analysis = use
            } catch (e: Exception) { Log.e(TalkSocket.TAG, "enrol camera not started", e); status.text = "The camera did not start."; start.isEnabled = true }
        }, mainExecutor)
    }

    // Worker thread. One view every GAP_MS at most; a view counts only with exactly one face, big enough, and (after the first)
    // close to the views so far, so a second person walking past is not learned under this name.
    private fun frame(image: ImageProxy) {
        try {
            val n = learning ?: return
            val now = SystemClock.elapsedRealtime()
            if (now - lastMs < GAP_MS) return
            lastMs = now
            val e = embed ?: try { FaceEmbed(this).also { embed = it } } catch (t: Throwable) {
                Log.e(TalkSocket.TAG, "face model not started", t); learning = null
                runOnUiThread { status.text = "The face model did not start."; start.isEnabled = true }; return
            }
            val full = image.toBitmap()
            val turn = image.imageInfo.rotationDegrees
            val side = if (turn % 180 == 0) full.width else full.height
            val m = Matrix().apply { postRotate(turn.toFloat()); val s = minOf(1f, 720f / side); postScale(s, s) }
            val up = Bitmap.createBitmap(full, 0, 0, full.width, full.height, m, true)
            val shot = try { e.shot(up) } finally { if (up !== full) up.recycle(); full.recycle() }
            val note = when {
                shot == null -> "No face found. Come a little closer."
                shot.faces > 1 -> "Only one face, please."
                prints.isNotEmpty() && FaceMatch.cosine(shot.print, FaceMatch.unit(mean(prints))) < SAME_MIN -> "That looks like someone else. Hold still."
                else -> { prints.add(shot.print); null }
            }
            val got = prints.size
            runOnUiThread { shot?.crop?.let { seen.setImageBitmap(it) }; status.text = note ?: "Good. $got of $VIEWS" }
            if (got >= VIEWS) {
                learning = null
                val all = FaceBook.add(FaceBook.load(this), n, prints.toList())
                FaceBook.save(this, all)
                runOnUiThread { people = all; status.text = "Learned $n. The robot will say hi to $n."; start.isEnabled = true; showPeople() }
            }
        } catch (t: Exception) { // the model or the save failed: stop, say so, and let him start again
            Log.e(TalkSocket.TAG, "enrol frame failed", t)
            learning = null
            runOnUiThread { status.text = "Something went wrong. Tap Start to try again."; start.isEnabled = true }
        } finally { image.close() }
    }

    private fun mean(v: List<FloatArray>) = FloatArray(FaceMatch.SIZE) { i -> v.sumOf { it[i].toDouble() }.toFloat() / v.size }

    private fun showPeople() {
        list.removeAllViews()
        if (people.isEmpty()) list.addView(text("Nobody yet. Until someone is learned, the robot says hi to every face.", 16f))
        for (p in people) {
            val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
            row.addView(text("${p.name} (${p.prints.size} views)", 18f), LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
            row.addView(Button(this).apply { text = "Forget"; contentDescription = "Forget ${p.name}"; setOnClickListener {
                worker.execute { // read and write on the worker, like a save after learning: two quick Forgets cannot undo each other
                    val all = FaceBook.forget(FaceBook.load(this@EnrolActivity), p.name)
                    FaceBook.save(this@EnrolActivity, all)
                    runOnUiThread { people = all; showPeople() }
                }
            } })
            list.addView(row)
        }
    }

    private fun text(s: String, size: Float) = TextView(this).apply { text = s; textSize = size; setTextColor(Color.WHITE); setPadding(0, dp(6), 0, dp(6)) }
    private fun dp(v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt()

    // Leaving this screen: onPause runs before the desk face's onResume, so the camera is free and any save is on disk
    // before the desk face binds its camera and reads faces.txt. A learn cut short here is dropped; Start begins again.
    override fun onPause() {
        learning = null
        analysis?.let { cameras?.unbind(it) }; analysis = null; cameras = null
        try { worker.submit {}.get(2, java.util.concurrent.TimeUnit.SECONDS) } catch (e: Exception) { Log.e(TalkSocket.TAG, "enrol save still running", e) }
        if (!isFinishing) { start.isEnabled = true; if (prints.size < VIEWS) status.text = "Paused. Tap Start to learn again." }
        super.onPause()
    }

    override fun onDestroy() {
        learning = null
        worker.execute { embed?.close(); embed = null }
        worker.shutdown()
        super.onDestroy()
    }

    companion object {
        const val VIEWS = 10
        private const val GAP_MS = 500L
        private const val SAME_MIN = 0.35f // a view this far from the others is not the same person
    }
}
