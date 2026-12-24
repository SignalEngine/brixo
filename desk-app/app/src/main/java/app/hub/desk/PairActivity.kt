package app.hub.desk

import android.Manifest
import android.app.AlertDialog
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.TypedValue
import android.webkit.CookieManager
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.common.InputImage
import okhttp3.OkHttpClient
import java.util.concurrent.TimeUnit

// Pairing: scan the QR on the computer, open a brixo://pair link, or paste it. Nothing is saved until the computer answers 200.
class PairActivity : ComponentActivity() {
    private val main = Handler(Looper.getMainLooper())
    private val http = OkHttpClient.Builder().callTimeout(8, TimeUnit.SECONDS).followRedirects(false).build()
    private val scanner by lazy { BarcodeScanning.getClient() }
    private var cameras: ProcessCameraProvider? = null
    private var asking: Pairing? = null // the pairing being checked, kept for Retry
    private lateinit var form: LinearLayout
    private lateinit var away: LinearLayout
    private lateinit var awayTitle: TextView
    private lateinit var preview: PreviewView
    private lateinit var paste: EditText
    private lateinit var status: TextView

    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        val pad = dp(24)
        val col = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(pad, pad, pad, pad); setBackgroundColor(Color.BLACK) }
        form = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        form.addView(text("On your computer, open 127.0.0.1:8791/setup. Scan its QR code with your phone's camera.", 20f))
        form.addView(button("Scan QR") { scan() })
        preview = PreviewView(this).apply { visibility = View.GONE; contentDescription = "Camera, looking for the QR code" }
        form.addView(preview, LinearLayout.LayoutParams(MATCH_PARENT, dp(300)))
        form.addView(text("Or paste the brixo://pair… link", 16f))
        paste = EditText(this).apply { darkInput(); setSingleLine(); textSize = 16f; contentDescription = "Or paste the brixo://pair… link" }
        form.addView(paste)
        form.addView(button("Pair") { PairLink.parse(paste.text.toString())?.let { offer(it) } ?: say(PairLink.INVALID) })
        form.addView(button("Connect Health") { startActivity(Intent(this, HealthActivity::class.java)) }) // not a shortcut: Android allows 5
        away = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; visibility = View.GONE }
        awayTitle = text(AWAY_TEXT, 24f)
        away.addView(awayTitle)
        away.addView(text("Check your computer is awake, Tailscale is on for both devices, and run hub doctor.", 18f))
        // Retry goes through offer: it asks again if the trusted computer changed meanwhile.
        away.addView(button("Retry") { asking?.let { offer(it) } })
        away.addView(button("Re-pair") { away.visibility = View.GONE; form.visibility = View.VISIBLE })
        status = text("", 18f).apply { accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE }
        col.addView(status); col.addView(form); col.addView(away)
        val scroll = ScrollView(this).apply { setBackgroundColor(Color.BLACK); addView(col, MATCH_PARENT, WRAP_CONTENT) }
        val stamp = text("build ${BuildConfig.STAMP}", 12f).apply { setTextColor(0xFF888888.toInt()); setPadding(dp(8), dp(4), dp(8), dp(4)) }
        setContentView(FrameLayout(this).apply { addView(scroll); addView(stamp, FrameLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT, Gravity.BOTTOM or Gravity.END)) })
        if (intent.getBooleanExtra(REFUSED, false)) say(REFUSED_TEXT)
        open(intent)
    }

    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); open(intent) }

    private fun open(i: Intent) {
        val link = i.dataString ?: return
        i.data = null
        PairLink.parse(link)?.let { offer(it) } ?: say(PairLink.INVALID)
    }

    // A phone that is already paired never changes computers without a yes.
    private fun offer(p: Pairing) {
        val old = Server.pairing
        if (!needsYes(old, p)) return check(p, old)
        AlertDialog.Builder(this).setMessage(if (old == null) PairLink.newQuestion(p) else PairLink.replaceQuestion(p, old))
            .setPositiveButton("Pair") { _, _ -> check(p, old) }.setNegativeButton("Cancel", null).show()
    }

    private fun check(p: Pairing, before: Pairing?) {
        asking = p
        stopScan()
        form.visibility = View.GONE; away.visibility = View.GONE
        say("Connecting to your computer…")
        Thread {
            var code: Int? = null; var body: String? = null
            try {
                // /api/desk/cooking has no side effect, so the check cannot use up a pending card.
                pairingProbe(http, p).execute().use { code = it.code; body = it.peekBody(64 * 1024).string() } // bounded: the real answer is a few bytes
            } catch (_: Exception) { body = null } // unreachable, or an answer that is not the brain's
            val result = probeResult(code, body?.takeIf { it.isNotEmpty() })
            main.post { if (!isDestroyed && asking === p) answer(p, result, before) }
        }.start()
    }

    private fun answer(p: Pairing, result: PairResult, before: Pairing?) {
        when (result) {
            PairResult.PAIRED -> {
                if (!sameTrust(Server.pairing, before)) { awayTitle.text = CHANGED_TEXT; away.visibility = View.VISIBLE; say(""); return }
                // The old computer's cookie must not go to the new one; the Hub sets the new cookie itself on the first face load.
                CookieManager.getInstance().removeAllCookies { _ ->
                    if (isDestroyed || asking !== p) return@removeAllCookies // a newer request or a closed screen owns the outcome
                    if (!sameTrust(Server.pairing, before)) { // the commit point: re-checked right before saving
                        awayTitle.text = CHANGED_TEXT; away.visibility = View.VISIBLE; say("")
                        return@removeAllCookies
                    }
                    Server.save(p)
                    AlertService.paired(this)
                    if (BuildConfig.BRIXO_PAIRING_PREVIEW && Mode.fresh(this)) Mode.set(this, false)
                    HealthSync.now(this) // a stale "401" line is replaced at once, not at the next 5-min gap
                    stopService(Intent(this, WakeService::class.java)) // the voice session may still be on the old computer; MainActivity starts it again
                    Toast.makeText(this, "Paired", Toast.LENGTH_SHORT).show()
                    startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TASK or Intent.FLAG_ACTIVITY_NEW_TASK)) // the face page reloads with the new Hub
                    finish()
                }
            }
            PairResult.REFUSED -> { form.visibility = View.VISIBLE; say(REFUSED_TEXT) }
            PairResult.UNREACHABLE -> { awayTitle.text = AWAY_TEXT; say(""); away.visibility = View.VISIBLE }
        }
    }

    private fun scan() {
        if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) return startScan()
        AlertDialog.Builder(this).setMessage("Brixo needs the camera to read the pairing code.")
            .setPositiveButton("Continue") { _, _ -> requestPermissions(arrayOf(Manifest.permission.CAMERA), 1) }.show()
    }

    override fun onRequestPermissionsResult(code: Int, permissions: Array<String>, results: IntArray) {
        super.onRequestPermissionsResult(code, permissions, results)
        if (results.firstOrNull() == PackageManager.PERMISSION_GRANTED) startScan() else say("Allow the camera in Settings, or paste the link below.")
    }

    private fun startScan() {
        say("")
        preview.visibility = View.VISIBLE
        val future = ProcessCameraProvider.getInstance(this)
        future.addListener({
            if (isDestroyed || preview.visibility != View.VISIBLE) return@addListener
            try {
                val show = Preview.Builder().build().also { it.surfaceProvider = preview.surfaceProvider }
                val read = ImageAnalysis.Builder().setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST).build().also { it.setAnalyzer(mainExecutor, ::frame) }
                val provider = future.get()
                provider.unbindAll()
                provider.bindToLifecycle(this, CameraSelector.DEFAULT_BACK_CAMERA, show, read)
                cameras = provider
            } catch (e: Exception) { stopScan(); say("The camera did not start. Paste the link below.") }
        }, mainExecutor)
    }

    @androidx.annotation.OptIn(androidx.camera.core.ExperimentalGetImage::class)
    private fun frame(image: ImageProxy) {
        val picture = image.image ?: return image.close()
        scanner.process(InputImage.fromMediaImage(picture, image.imageInfo.rotationDegrees))
            .addOnSuccessListener { codes -> codes.firstNotNullOfOrNull { it.rawValue }?.let { read(it) } }
            .addOnCompleteListener { image.close() }
    }

    private fun read(code: String) {
        if (cameras == null) return // a late frame after the code was taken
        PairLink.scanProblem(code)?.let { say(it); return } // keep looking: the right code is next to it
        stopScan()
        PairLink.parse(code)?.let { offer(it) }
    }

    private fun stopScan() {
        cameras?.unbindAll(); cameras = null
        preview.visibility = View.GONE
    }

    override fun onDestroy() {
        main.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    private fun say(s: String) { if (status.text.toString() != s) status.text = s }
    private fun text(s: String, size: Float) = TextView(this).apply { text = s; textSize = size; setTextColor(Color.WHITE); setPadding(0, dp(8), 0, dp(8)) }
    private fun button(s: String, tap: () -> Unit) = Button(this).apply { text = s; textSize = 20f; minHeight = dp(56); setOnClickListener { tap() } }
    private fun dp(v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt()

    companion object {
        const val REFUSED = "refused" // opened because the computer no longer accepts this phone
        private const val REFUSED_TEXT = "This phone's pairing no longer works. Scan the QR again."
        private const val CHANGED_TEXT = "Pairing changed while checking. Try again."
        private const val AWAY_TEXT = "Can't reach your computer"
    }
}
