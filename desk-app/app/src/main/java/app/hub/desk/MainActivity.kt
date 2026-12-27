package app.hub.desk

import android.app.KeyguardManager
import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.Log
import android.util.Size
import android.app.AlertDialog
import android.view.Gravity
import android.view.View
import android.view.ViewConfiguration
import android.view.WindowInsets
import android.view.WindowManager
import android.hardware.display.DisplayManager
import org.json.JSONObject
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.FileProvider
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageCapture
import androidx.camera.core.ImageCaptureException
import androidx.camera.core.ImageProxy
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import okhttp3.Call
import okhttp3.Callback
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

// The robot's face: Hub's /?desk=1 page, full screen, screen kept on. The page only draws; WakeService tells it what to show.
class MainActivity : ComponentActivity() {
    private lateinit var web: WebView
    private val main = Handler(Looper.getMainLooper())
    private lateinit var stamp: TextView
    private var clearWhenDocked: Boolean? = null // set by dock(): the history is cleared once the page for that mode has loaded
    private var checkGen = 0 // main thread only; a check from before a dock or a Retry tap is ignored
    private var chooser: ValueCallback<Array<Uri>>? = null
    private var pendingPhoto: WebChromeClient.FileChooserParams? = null
    private var photoUri: Uri? = null
    private var photoChooser: ValueCallback<Array<Uri>>? = null
    private var unlocking = false // the phone's PIN screen is up: more Undock taps wait for it
    private val unlockLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { res -> unlocking = false; if (res.resultCode == RESULT_OK) dock(false, unlocked = true) }
    private val chooserLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { res -> deliver(WebChromeClient.FileChooserParams.parseResult(res.resultCode, res.data)?.filter { pickable(it.scheme, it.authority, packageName) }?.toTypedArray()) }
    private val takePicture = registerForActivityResult(ActivityResultContracts.TakePicture()) { success ->
        val uri = photoUri
        val callback = photoChooser
        photoUri = null
        photoChooser = null
        if (callback != null && chooser === callback) deliver(if (success && uri != null) arrayOf(uri) else null)
    }

    private fun launchPhoto() {
        if (chooser == null) return
        try {
            val photos = File(cacheDir, "photos")
            photos.mkdirs()
            val cutoff = System.currentTimeMillis() - TimeUnit.DAYS.toMillis(1)
            photos.listFiles()?.filter { it.isFile && it.lastModified() < cutoff }?.forEach { it.delete() }
            val file = File.createTempFile("photo-", ".jpg", photos)
            val uri = FileProvider.getUriForFile(this, "$packageName.photos", file)
            photoUri = uri
            photoChooser = chooser
            takePicture.launch(uri)
        } catch (_: Exception) {
            photoUri = null
            photoChooser = null
            deliver(null)
        }
    }

    private fun deliver(v: Array<Uri>?) { chooser?.onReceiveValue(v); chooser = null }
    private val http = OkHttpClient.Builder().addInterceptor(Server.bearer).callTimeout(5, TimeUnit.SECONDS).build()
    private var offline = false
    @Volatile private var revoked = false // Hub refused the token and the pairing was cleared: this screen is closing
    private var displayListening = false
    private var noMic = false
    private var asleep = false              // muted: low-power sleep (dim screen, camera off)
    private var dimmed = false              // nobody for 10 min: dim screen, camera still on
    private var menuOpenFn: (() -> Unit)? = null // the one this activity set; onDestroy clears only that
    @Volatile private var destroyed = false // set in onDestroy: nothing that finishes later may touch the WebView or plan a retry
    private var check: Call? = null         // the Hub check in flight, if any
    private var previewProbeSnapshot: Pairing? = null
    private val faceFn: (String) -> Unit = { json -> if (!destroyed) { sleep(JSONObject(json).optBoolean("muted")); watch?.gameAllowed = gameOk(json); web.evaluateJavascript("window.dispatchEvent(new CustomEvent('desk',{detail:$json}))", null) } }
    // A game or the game menu may run (and two fists may open the menu) only while Jarvis is waiting and not muted.
    private fun gameOk(json: String) = JSONObject(json).let { it.optString("app") == "waiting" && !it.optBoolean("muted") }
    // Hub's game message, once the talk has ended (WakeService.game): the game starts on the camera's worker. No camera: the face says so.
    private val undockFn: () -> Unit = { later { dock(false) } }
    private val gameFn: (String) -> Unit = { name ->
        if (!destroyed && (name == "rps" || name == "focus" || name == "edge" || name == "dots" || name == "countdown" || name == "menu")) {
            val w = watch
            val at = android.os.SystemClock.elapsedRealtime()
            val blank = ".".repeat(42)
            if (w == null) eventFn("desk-game", when (name) {
                "menu" -> """{"game":"menu","state":"cancelled","cur":-1,"fill":0,"tall":true,"by":"voice","why":"camera","at":$at}"""
                "focus" -> """{"game":"c4","state":"cancelled","board":"$blank","cur":-1,"fill":0,"n":0,"g":1,"left":${FocusGame.BREAK_MS},"by":"voice","why":"camera","at":$at}"""
                "edge" -> """{"game":"edge","state":"cancelled","g":0,"by":"voice","why":"camera","at":$at}"""
                "dots" -> """{"game":"dots","state":"cancelled","g":0,"by":"voice","why":"camera","at":$at}"""
                "countdown" -> """{"game":"countdown","state":"cancelled","g":0,"by":"voice","why":"camera","at":$at}"""
                else -> """{"game":"rps","state":"cancelled","round":1,"james":0,"jarvis":0,"n":0,"by":"voice","why":"camera","at":$at}"""
            })
            else { dim(false); w.startGame(name, "voice") }
        }
    }
    private val levelFn: (Float) -> Unit = { v -> if (!destroyed) web.evaluateJavascript("window.dispatchEvent(new CustomEvent('desk-level',{detail:$v}))", null) }
    // name is one of the app's own event names; json is JSON text from Hub or built by the app
    // The front camera, only while the face is on screen: FaceWatch notices him (on the phone only), ImageCapture takes the one "what's this?" photo.
    private var cameras: ProcessCameraProvider? = null
    @Volatile private var watch: FaceWatch? = null // volatile: the page asks canMenu from the WebView's thread
    private var capture: ImageCapture? = null
    private val photoWorker = Executors.newSingleThreadExecutor()
    private val cameraFn: (done: (ByteArray?, Boolean) -> Unit) -> Unit = { done -> takePhoto(done) }
    // Face ID for this camera session: on while anyone is enrolled. whoJson is this visit's answer for desk-seen: "\"Robin\"", false (a stranger) or null (not known yet).
    private var idOn = false
    private var camGen = 0 // bumped when the camera stops: a callback from an older FaceWatch, still queued on the main thread, is dropped
    private var whoJson = "null"
    private val eventFn: (String, String) -> Unit = { name, json -> if (!destroyed) web.evaluateJavascript("window.dispatchEvent(new CustomEvent('$name',{detail:$json}))", null) }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        if (startupRoute(BuildConfig.BRIXO_PAIRING_PREVIEW, Server.pairing) == StartupRoute.PAIR) {
            openPairing(refused = false)
            return
        }
        val saved0 = saved?.takeIf { it.containsKey(DOCKED) }?.getBoolean(DOCKED)
        val tap = saved0 == null && launcherTap(intent?.action, intent?.categories, intent?.flags ?: 0)
        Mode.load(this, saved0, tap && Mode.fresh(this)) // a fresh install opens in the hand; otherwise an icon tap undocks below, through dock(false) and its PIN check
        if (Mode.docked) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) // in the hand the screen sleeps as on any app
        Desk.service?.modeChanged() // a running service may still hold the mic from the other mode
        web = WebView(this)
        web.setBackgroundColor(0xFF070A09.toInt())
        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true
        web.settings.mediaPlaybackRequiresUserGesture = false // Jarvis's game lines are played by the face page on a game event, with no tap
        web.addJavascriptInterface(Bridge(), "HubDesk")
        web.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(r: PermissionRequest) {
                val hub = TalkSocket.hubOrNull; if (hub == null) { r.deny(); return }
                val o = Uri.parse(r.origin.toString()); val h = Uri.parse(hub)
                if (o.scheme == h.scheme && o.host == h.host && o.port == h.port && micAllowed() && PermissionRequest.RESOURCE_AUDIO_CAPTURE in r.resources) r.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) else r.deny()
            }
            override fun onShowFileChooser(v: WebView, cb: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                deliver(null); chooser = cb
                pendingPhoto = null
                if (wantsCamera(params.acceptTypes, params.isCaptureEnabled)) {
                    if (cameraAllowed()) launchPhoto()
                    else {
                        pendingPhoto = params
                        requestPermissions(arrayOf(Manifest.permission.CAMERA), CAMERA_PHOTO)
                    }
                    return true
                }
                try { chooserLauncher.launch(params.createIntent()) } catch (e: Exception) { deliver(null) }
                return true
            }
        }
        web.setDownloadListener { url, _, disposition, _, _ -> download(url, disposition) }
        web.webViewClient = object : WebViewClient() {
            // Only Hub's own pages (and the bundled offline page) may load here: the HubDesk bridge is theirs alone.
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url.toString()
                val hub = TalkSocket.hubOrNull ?: return true // the pairing is gone: nothing loads here
                if (url.startsWith("$hub/")) return false
                if (opensOutside(url, hub, Mode.docked)) try { startActivity(Intent(Intent.ACTION_VIEW, request.url)) } catch (e: Exception) { Toast.makeText(this@MainActivity, "No app can open this link", Toast.LENGTH_SHORT).show() }
                return true
            }
            override fun onPageFinished(view: WebView, url: String?) { val w = clearWhenDocked; val hub = TalkSocket.hubOrNull; if (w != null && url != null && hub != null && isTarget(url, w, hub)) { clearWhenDocked = null; view.clearHistory() }; val a = afterHome; if (a != null && !offline && url != null && hub != null && url.startsWith("$hub/")) { afterHome = null; view.loadUrl(a) } } // Back in the hand never returns to the face
            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) { if (request.isForMainFrame) showOffline() }
            override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
                if (!request.isForMainFrame) return
                val pairing = Server.pairing
                if (BuildConfig.BRIXO_PAIRING_PREVIEW && (response.statusCode == 401 || response.statusCode == 403) && pairing != null && sameOrigin(request.url.toString(), pairing)) checkPreviewPairing(pairing)
                else if (offlineOnHttp(Mode.docked, response.statusCode)) showOffline()
            }
        }
        stamp = TextView(this).apply { text = "build ${BuildConfig.STAMP}"; textSize = 10f; setTextColor(0xFF888888.toInt()); val p = (6 * resources.displayMetrics.density).toInt(); setPadding(p, 0, p, p / 3); visibility = if (Mode.docked) View.VISIBLE else View.GONE }
        setContentView(FrameLayout(this).apply { addView(web); addView(stamp, FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM or Gravity.END)) })
        // The back gesture (a swipe from the screen's edge) is the page's Menu button. Always on, so back never closes the app.
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (destroyed) return
                when (backRoute(Mode.docked, web.canGoBack())) { BackRoute.PAGE_BACK -> { web.goBack(); return }; BackRoute.TASK_BACK -> { moveTaskToBack(true); return }; BackRoute.DESK_BACK -> {} }
                // While a timer rings, go to the menu from here: its later rounds take the "Time's up" card off, and the page's back does nothing on a bare face.
                if (watch != null && Desk.service?.alarmRinging == true) openMenu()
                else web.evaluateJavascript("window.dispatchEvent(new Event('desk-back'))", null)
            }
        })
        if (Mode.docked) window.insetsController?.hide(WindowInsets.Type.systemBars())

        Desk.face = faceFn
        Desk.level = levelFn
        Desk.event = eventFn
        Desk.camera = cameraFn
        Desk.game = gameFn
        Desk.undock = undockFn
        if (saved != null || !openAlert(intent)) web.loadUrl(home())
        AlertService.start(this)
        AlertService.releaseIfPending(this)
        if (BuildConfig.BRIXO_PAIRING_PREVIEW) Server.pairing?.let(::checkPreviewPairing)
        HealthSync.schedule(this) // KEEP: safe on every launch; the worker checks the permissions itself
        if (tap) dock(false)

        val need = arrayOf(Manifest.permission.RECORD_AUDIO, Manifest.permission.POST_NOTIFICATIONS).let { if (Mode.docked) it + Manifest.permission.CAMERA else it }.filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
        if (need.isEmpty()) WakeService.start(this) else requestPermissions(need.toTypedArray(), 1)
    }

    override fun onRequestPermissionsResult(code: Int, permissions: Array<String>, results: IntArray) {
        super.onRequestPermissionsResult(code, permissions, results)
        if (code == CAMERA_PHOTO) {
            val pending = pendingPhoto
            pendingPhoto = null
            if (pending != null) {
                if (cameraAllowed()) launchPhoto()
                else {
                    deliver(null)
                    Toast.makeText(this, "Camera is off: Settings > Apps > Brixo > Permissions", Toast.LENGTH_SHORT).show()
                }
            }
            return
        }
        if (code == CAMERA_DOCK) { startCamera(); return } // the camera prompt on Dock: no service start, no mic notice
        if (code == CAMERA_RETRY) { // Retry on the "Camera is off" card: Android no longer asks after two refusals, so open the app's settings page
            if (cameraAllowed()) startCamera() else startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))
            return
        }
        if (micAllowed()) WakeService.start(this) else showNoMic()
        startCamera() // the camera is optional: refused, the robot still talks, it just cannot see
    }

    // An icon tap while the app is already open (singleTask) goes to the hand; recents and other starts keep the mode.
    override fun onNewIntent(i: Intent) {
        super.onNewIntent(i)
        setIntent(i)
        if (!Server.ready()) { openPairing(refused = false); return }
        if (launcherTap(i.action, i.categories, i.flags)) dock(false)
        if (::web.isInitialized) openAlert(i)
    }

    // A tap on a phone alert. In the hand it opens the alert's page; docked, the face stays. Any app can send this intent, so the path is checked here.
    private var afterHome: String? = null // the alert's page, loaded once the first load has set the cookie
    private fun openAlert(i: Intent?): Boolean {
        if (i?.action != AlertRules.OPEN) return false
        i.action = null // once
        val hub = TalkSocket.hubOrNull ?: return false
        if (Mode.docked) return false
        leaveOffline() // else a check that is still running loads home over the alert
        val to = hub + AlertRules.safePath(hub, i.getStringExtra(AlertRules.PATH))
        val p = Server.pairing
        if (p != null && !hasCookie(p)) { afterHome = to; web.loadUrl(home()) } else web.loadUrl(to)
        return true
    }

    override fun onSaveInstanceState(out: Bundle) { super.onSaveInstanceState(out); out.putBoolean(DOCKED, Mode.docked) }

    // Docked: the face page, kept on, camera. In the hand: the Life Hub pages. The wake word only listens when docked (WakeService.syncMode).
    private fun leaveOffline() { offline = false; checkGen++; main.removeCallbacks(retry); check?.cancel() }

    private fun home() = Server.pairing?.let { it.page(hasCookie(it), Mode.docked) } ?: TalkSocket.hubOrNull?.let { if (Mode.docked) "$it/?desk=1" else "$it/" } ?: "about:blank"

    private fun dock(on: Boolean, unlocked: Boolean = false) {
        if (destroyed || on == Mode.docked) return
        // The docked phone sits unlocked on a desk: leaving the face for Life Hub asks for the phone's own PIN or fingerprint first.
        val keyguard = getSystemService(KeyguardManager::class.java)
        if (needsUnlock(on, unlocked, keyguard.isDeviceSecure)) {
            if (unlocking) return
            val ask = keyguard.createConfirmDeviceCredentialIntent("Open Life Hub", null) ?: return dock(false, unlocked = true)
            unlocking = true; unlockLauncher.launch(ask); return
        }
        Mode.set(this, on)
        Desk.service?.modeChanged()
        clearWhenDocked = on
        afterHome = null; leaveOffline()
        stopCamera()
        stamp.visibility = if (on) View.VISIBLE else View.GONE
        if (on) {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            window.insetsController?.hide(WindowInsets.Type.systemBars())
            startCamera() // refused: the robot still works without it
            if (!cameraAllowed()) askCameraOnDock()
            applyBrightness() // the mute/dim state carries over into the face
        } else {
            applyBrightness() // back to the phone's own brightness
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            window.insetsController?.show(WindowInsets.Type.systemBars())
        }
        if (on && noMic) showNoMic() else web.loadUrl(home())
    }

    // Dock with the camera refused: ask. After Android will not ask again (asked before, and no rationale to show) the settings page is offered once, never again.
    private fun askCameraOnDock() {
        val mode = getSharedPreferences("mode", MODE_PRIVATE)
        if (mode.getBoolean("camera_asked", false) && !shouldShowRequestPermissionRationale(Manifest.permission.CAMERA)) {
            if (mode.contains("camera_settings_shown")) return
            mode.edit().putBoolean("camera_settings_shown", true).apply()
            AlertDialog.Builder(this).setMessage("The camera is off for Brixo. Open settings to allow it, or leave it off.")
                .setPositiveButton("Open settings") { _, _ -> startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null))) }
                .setNegativeButton("Not now", null).show()
            return
        }
        AlertDialog.Builder(this).setMessage("The camera lets Brixo see you. It is optional.")
            .setPositiveButton("Continue") { _, _ -> mode.edit().putBoolean("camera_asked", true).apply(); requestPermissions(arrayOf(Manifest.permission.CAMERA), CAMERA_DOCK) }.show()
    }

    // Back from Settings with the microphone allowed: start listening and show the face again.
    override fun onResume() {
        super.onResume()
        if (!Server.ready()) { openPairing(refused = false); return }
        if (!::web.isInitialized) return
        if (BuildConfig.BRIXO_PAIRING_PREVIEW) Server.pairing?.let(::checkPreviewPairing)
        Desk.service?.testHold(false) // the face is on screen, so no mic test or Teach Jarvis run is running
        Desk.service?.modeChanged()
        if (noMic && micAllowed()) { noMic = false; WakeService.start(this); web.loadUrl(home()) }
        if (::web.isInitialized) eventFn("desk-style", "\"${FaceStyle.read(FaceStyle.prefs(this))}\"") // changed on the Face style screen
        getSystemService(DisplayManager::class.java).registerDisplayListener(turned, null); displayListening = true
        startCamera()
        turnCamera() // turned while paused
        main.removeCallbacks(healthLoop); main.postDelayed(healthLoop, HEALTH_LOOP_MS)
        val t = android.os.SystemClock.elapsedRealtime()
        if (t - lastHealthPost >= HEALTH_GAP_MS) { lastHealthPost = t; HealthSync.now(this) } // the Health numbers on every return to the app, at most once in 5 min
    }

    // A turn of the phone, the upside-down flip too (that one sends no onConfigurationChanged): the camera is told which way is up.
    private val turned = object : DisplayManager.DisplayListener {
        override fun onDisplayAdded(id: Int) {}
        override fun onDisplayRemoved(id: Int) {}
        override fun onDisplayChanged(id: Int) = turnCamera()
    }

    private fun turnCamera() {
        val r = cameraRotation(display?.rotation)
        watch?.analysis?.targetRotation = r; capture?.targetRotation = r
    }

    override fun onPause() {
        if (displayListening) { getSystemService(DisplayManager::class.java).unregisterDisplayListener(turned); displayListening = false }
        if (::web.isInitialized) stopCamera() // the camera runs only while the face is on screen
        main.removeCallbacks(healthLoop) // Health Connect cannot be read from the background: the loop runs only on screen
        super.onPause()
    }

    private fun cameraAllowed() = checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED

    private fun startCamera() {
        if (destroyed || !Mode.docked || asleep || watch != null || capture != null || !cameraAllowed()) return
        val refreshFeatures: () -> Unit = { TalkSocket.hubOrNull?.let { Features.refresh(this, http, it) }; Unit } // the menu hides what Hub has switched off
        refreshFeatures()
        menuOpenFn = refreshFeatures
        Features.onMenuOpen = refreshFeatures // and every menu open asks again: the answer applies from the next open
        val people = FaceBook.load(this)
        idOn = people.isNotEmpty(); whoJson = "null"
        if (!idOn) eventFn("desk-who", """{"off":true,"why":"nobody enrolled"}""") // 11-16..22: face ID silent for 6 days with no sign why
        val gen = camGen
        val w = FaceWatch(this, people, { d -> later { if (gen == camGen) who(d) } }, { frames, faces, hands, waves, salutes -> later { eventFn("desk-camera", """{"frames":$frames,"faces":$faces,"hands":$hands,"waves":$waves,"salutes":$salutes}""") } },
            onGesture = { k, at -> later { if (!(k == GestureKind.WAVE && Desk.service?.waveStop(at) == true)) eventFn("desk-gesture", """{"kind":"${k.name.lowercase()}"}""") } }, // a wave while he speaks stops him and is not waved back
            onClip = { json -> later { eventFn("desk-hands", json) } },
            // a stopped camera's last game events must not clear a newer game
            onGame = { json -> later { if (gen == camGen) eventFn("desk-game", json) } }) { ev -> later { if (gen == camGen) presence(ev) } }
        watch = w
        w.gameAllowed = gameOk(Desk.latest)
        val future = ProcessCameraProvider.getInstance(this)
        future.addListener({
            if (destroyed || watch !== w) return@addListener // paused or destroyed while the camera was opening
            try {
                val cap = ImageCapture.Builder().setJpegQuality(PHOTO_QUALITY)
                    .setResolutionSelector(ResolutionSelector.Builder().setResolutionStrategy(ResolutionStrategy(Size(PHOTO_SIDE, PHOTO_SIDE * 3 / 4), ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER)).build())
                    .build()
                val provider = future.get()
                provider.unbindAll()
                provider.bindToLifecycle(this, CameraSelector.DEFAULT_FRONT_CAMERA, w.analysis, cap)
                cameras = provider; capture = cap
                turnCamera()
            } catch (e: Exception) { // no front camera, or it is in use: the robot works without it
                Log.e(TalkSocket.TAG, "camera not started", e)
                stopCamera()
            }
        }, mainExecutor)
    }

    // Muted = low-power sleep: the screen at its lowest brightness and the camera off (muted, nothing uses it). Unmuting wakes both.
    private fun sleep(on: Boolean) {
        if (on == asleep) return
        asleep = on
        applyBrightness()
        if (on) stopCamera() else startCamera()
    }

    // Menu or back (main thread). No camera: nothing, and a talk or a ring is left alone.
    private fun openMenu() {
        val w = watch ?: return
        Desk.service?.endTalkForMenu()
        w.toMenu()
    }

    private fun stopCamera() {
        // only this activity's own uses: an unbindAll here could take the camera from the "Learn a face" screen
        cameras?.let { c -> watch?.analysis?.let { c.unbind(it) }; capture?.let { c.unbind(it) } }; cameras = null; capture = null
        watch?.stop(); watch = null; camGen++
        dim(false)
    }

    private fun presence(ev: PresenceEvent) {
        if (watch == null) return // the camera stopped while this event was on its way
        when (ev) {
            // score: the face detector's, so Hub's presence log shows how sure it was (the face page reports it)
            is PresenceEvent.Seen -> { val sc = String.format(java.util.Locale.ROOT, "%.2f", watch?.faceScore ?: 0f); eventFn("desk-seen", if (idOn) """{"x":${ev.x},"score":$sc,"who":$whoJson}""" else """{"x":${ev.x},"score":$sc}""") }
            PresenceEvent.Away -> { whoJson = "null"; eventFn("desk-away", "{}") }
            PresenceEvent.Dim -> dim(true)
            PresenceEvent.Wake -> { dim(false); eventFn("desk-wake", "{}") }
        }
    }

    // The face page greets by name (or not at all, for a stranger) and Hub logs the score, so the threshold can be checked on real visits.
    private fun who(d: WhoDecision) {
        if (watch == null) return
        when (d) {
            is WhoDecision.Known -> { idOn = true; whoJson = JSONObject.quote(d.name); eventFn("desk-who", """{"name":$whoJson,"score":${d.score},"tries":${d.tries}}""") }
            is WhoDecision.Stranger -> { idOn = true; whoJson = "false"; eventFn("desk-who", """{"name":null,"score":${d.score},"tries":${d.tries}}""") }
            is WhoDecision.Off -> { idOn = false; whoJson = "null"; eventFn("desk-who", """{"off":true,"why":${JSONObject.quote(d.why)}}""") }
        }
    }

    // Nobody for 10 min: the screen dims but the camera stays on, so a movement wakes him. Muted (sleep) wins over this.
    private fun dim(on: Boolean) {
        if (on == dimmed) return
        dimmed = on
        eventFn("desk-dim", """{"on":$on}""") // the face page rests while dim, and stops resting when the camera stops
        applyBrightness()
    }

    // Sleep and dim belong to the face: in the hand the screen is the phone's own (Mode.kt brightnessFor).
    private fun applyBrightness() {
        window.attributes = window.attributes.apply { screenBrightness = brightnessFor(Mode.docked, asleep, dimmed, SLEEP_BRIGHTNESS, DIM_BRIGHTNESS) }
    }

    // "What's this?": one photo. done gets the JPEG (longest side 1280, quality 80, upright), or null; denied = the camera is not allowed.
    private fun takePhoto(done: (ByteArray?, Boolean) -> Unit) {
        if (!cameraAllowed()) return done(null, true)
        val cap = capture ?: return done(null, false)
        eventFn("desk-flash", "{}")
        cap.takePicture(photoWorker, object : ImageCapture.OnImageCapturedCallback() {
            override fun onCaptureSuccess(image: ImageProxy) {
                val jpeg = try { upright(image) } catch (e: Exception) { Log.e(TalkSocket.TAG, "photo not readable", e); null } finally { image.close() }
                done(jpeg, false)
            }
            override fun onError(e: ImageCaptureException) { Log.e(TalkSocket.TAG, "photo failed", e); done(null, false) }
        })
    }

    private fun upright(image: ImageProxy): ByteArray? {
        val buf = image.planes[0].buffer
        val raw = ByteArray(buf.remaining()).also { buf.get(it) }
        val src = BitmapFactory.decodeByteArray(raw, 0, raw.size) ?: return null
        val scale = minOf(1f, PHOTO_SIDE.toFloat() / maxOf(src.width, src.height))
        val m = Matrix().apply { postRotate(image.imageInfo.rotationDegrees.toFloat()); postScale(scale, scale) }
        val out = Bitmap.createBitmap(src, 0, 0, src.width, src.height, m, true)
        return ByteArrayOutputStream().also { out.compress(Bitmap.CompressFormat.JPEG, PHOTO_QUALITY, it) }.toByteArray()
    }

    private fun micAllowed() = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    // Without the microphone the robot cannot hear anything: say so on the face, with what to do.
    private fun showNoMic() {
        noMic = true
        if (showsNoMic(Mode.docked, micOk = false)) web.loadUrl("file:///android_asset/nomic.html") // in the hand Life Hub stays (text works)
    }

    // On screen the app posts too: the worker (30 min) may be held by the system. Started in onResume, stopped in onPause. now() is permission- and pairing-gated.
    private val healthLoop: Runnable = object : Runnable {
        override fun run() { if (destroyed) return; HealthSync.now(this@MainActivity); main.postDelayed(this, HEALTH_LOOP_MS) }
    }

    override fun onDestroy() {
        destroyed = true
        main.removeCallbacks(healthLoop)
        if (Desk.face === faceFn) Desk.face = null   // a newer activity may already have set its own
        if (Desk.level === levelFn) Desk.level = null
        if (Desk.event === eventFn) Desk.event = null
        if (Desk.camera === cameraFn) Desk.camera = null
        if (Desk.game === gameFn) Desk.game = null
        if (Desk.undock === undockFn) Desk.undock = null
        if (Features.onMenuOpen === menuOpenFn) Features.onMenuOpen = null // it holds this activity (and its network client) alive
        if (::web.isInitialized) stopCamera()
        photoWorker.shutdown()
        check?.cancel(); check = null
        main.removeCallbacksAndMessages(null)
        deliver(null)
        if (::web.isInitialized) web.destroy()
        super.onDestroy()
    }

    // The Hub page could not load (Hub down, or Tailscale not up yet after a reboot): the bundled offline face, and a check every 10 s.
    private fun showOffline() {
        if (destroyed || offline || showsNoMic(Mode.docked, !noMic)) return // the no-mic page owns only the face
        offline = true
        web.loadUrl("file:///android_asset/offline.html")
        main.postDelayed(retry, TalkSocket.RETRY_MS)
    }

    private val retry: Runnable = object : Runnable {
        override fun run() {
            if (destroyed) return
            val g = ++checkGen
            if (BuildConfig.BRIXO_PAIRING_PREVIEW) {
                val snapshot = Server.pairing
                if (snapshot == null) { openPairing(refused = false); return }
                enqueuePreviewProbe(snapshot, g, reloadOnPaired = true)
                return
            }
            val call = http.newCall(Request.Builder().url(home()).header("Cache-Control", "no-cache").build())
            check = call
            call.enqueue(object : Callback {
                override fun onFailure(call: Call, e: IOException) = later { if (g == checkGen && offline) again() }
                override fun onResponse(call: Call, response: Response) {
                    val ok = response.code == 200
                    response.close()
                    later { if (g != checkGen || !offline) return@later; if (ok) { offline = false; if (!showsNoMic(Mode.docked, !noMic)) web.loadUrl(home()) } else again() }
                }
            })
        }
    }
    private fun again() { main.postDelayed(retry, TalkSocket.RETRY_MS) }

    private fun checkPreviewPairing(snapshot: Pairing) {
        if (destroyed || !BuildConfig.BRIXO_PAIRING_PREVIEW || !sameTrust(Server.pairing, snapshot)) return
        if (previewProbeSnapshot?.let { sameTrust(it, snapshot) } == true && check?.isCanceled() == false) return
        checkGen++
        val generation = checkGen
        check?.cancel()
        enqueuePreviewProbe(snapshot, generation, reloadOnPaired = false)
    }

    private fun enqueuePreviewProbe(snapshot: Pairing, generation: Int, reloadOnPaired: Boolean) {
        val call = pairingProbe(http, snapshot)
        check = call
        previewProbeSnapshot = snapshot
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) = later { handlePreviewProbe(snapshot, PairResult.UNREACHABLE, generation, reloadOnPaired) }
            override fun onResponse(call: Call, response: Response) {
                val result = try { response.use { probeResult(it.code, it.peekBody(64 * 1024).string()) } }
                    catch (_: IOException) { PairResult.UNREACHABLE }
                later { handlePreviewProbe(snapshot, result, generation, reloadOnPaired) }
            }
        })
    }

    private fun handlePreviewProbe(snapshot: Pairing, result: PairResult, generation: Int, reloadOnPaired: Boolean) {
        if (destroyed || generation != checkGen || !sameTrust(Server.pairing, snapshot)) return
        check = null
        previewProbeSnapshot = null
        when (result) {
            PairResult.PAIRED -> { quietTried = false; if (reloadOnPaired) { offline = false; main.removeCallbacks(retry); web.loadUrl(home()) } }
            PairResult.REFUSED -> rejectPairing(snapshot)
            // A page already on screen stays: one quiet probe later, so a Hub blip does not blank a working page.
            PairResult.UNREACHABLE -> { if (offline) again() else if (!quietTried) quietRetry() else { quietTried = false; showOffline() } }
        }
    }

    private val previewRetry = Runnable { Server.pairing?.let { if (!destroyed && !revoked && !offline) checkPreviewPairing(it) } }
    private var quietTried = false // one quiet probe per outage, then the offline face
    private fun quietRetry() { quietTried = true; main.removeCallbacks(previewRetry); main.postDelayed(previewRetry, TalkSocket.RETRY_MS) }

    private fun rejectPairing(snapshot: Pairing) {
        if (!Server.clearIfCurrent(snapshot)) return
        // The pairing is gone: stop everything that would read the Hub address before this screen closes.
        revoked = true
        main.removeCallbacks(healthLoop); main.removeCallbacks(retry); main.removeCallbacks(previewRetry)
        Features.onMenuOpen = null
        if (::web.isInitialized) { web.stopLoading(); web.webViewClient = WebViewClient(); web.webChromeClient = WebChromeClient() }
        checkGen++
        check?.cancel(); check = null
        offline = false
        CookieManager.getInstance().setCookie(snapshot.url, "hub_token=; Max-Age=0; Path=/")
        CookieManager.getInstance().flush()
        stopService(Intent(this, WakeService::class.java))
        openPairing(refused = true)
    }

    private fun openPairing(refused: Boolean) {
        if (isFinishing || isDestroyed) return
        startActivity(pairingIntent(this, refused))
        finish()
    }

    private fun sameOrigin(url: String, pairing: Pairing): Boolean = try {
        val u = java.net.URI(url)
        val port = if (u.port == -1) if (u.scheme == "https") 443 else 80 else u.port
        "${u.scheme}://${u.host}:${port}" == pairing.origin
    } catch (_: Exception) { false }

    // A design file's link (Brixo Engineer). Anything that is not one does nothing.
    private fun download(url: String, disposition: String?) {
        val hub = TalkSocket.hubOrNull ?: return
        if (!maySave(url, hub)) return
        val name = saveName(disposition, url) ?: return
        val app = applicationContext
        val client = http.newBuilder().callTimeout(60, TimeUnit.SECONDS).build()
        Thread {
            val saved = try { saveToDownloads(app, client, url, name) } catch (e: Exception) { null }
            later {
                Toast.makeText(this, if (saved != null) "Saved in Downloads" else "I could not save it. Try again.", Toast.LENGTH_SHORT).show()
                if (saved != null && !Mode.docked) {
                    val send = Intent(Intent.ACTION_SEND).setType(mimeOf(name)).putExtra(Intent.EXTRA_STREAM, saved).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    try { startActivity(Intent.createChooser(send, null)) } catch (_: Exception) {}
                }
            }
        }.start()
    }

    // Run on the main thread, unless the activity has been destroyed by then (checked both when asked and when run).
    private fun later(fn: () -> Unit) { if (!destroyed && !revoked) main.post { if (!destroyed && !revoked) fn() } }

    // window.HubDesk in the page. Calls arrive on a WebView thread.
    private inner class Bridge {
        @JavascriptInterface fun ready() = later {
            faceFn(Desk.latest) // the page has just loaded: send the current state again
            watch?.gamePicture()?.let { eventFn("desk-game", it) } // and the game now showing, so a page that loaded late is never blank
            web.evaluateJavascript("innerWidth+'x'+innerHeight") { size -> if (!destroyed) Log.i(TalkSocket.TAG, "face page ready, CSS size $size, build ${BuildConfig.STAMP}") }
        }
        @JavascriptInterface fun docked(): Boolean = Mode.docked
        @JavascriptInterface fun dock(on: Boolean) = later { this@MainActivity.dock(on) }
        // Life Hub's settings list the phone's own screens (settings/table.ts). Only these names open anything.
        @JavascriptInterface fun hasAlerts(): Boolean = true // this app has the Phone alerts screen
        @JavascriptInterface fun canSave(): Boolean = true // this app saves design files to Downloads
        @JavascriptInterface fun openTool(name: String) = later { phoneTool(name)?.let { startActivity(Intent(this@MainActivity, it)) } }
        @JavascriptInterface fun toggleMute() = later { Desk.service?.toggleMute() }
        @JavascriptInterface fun faceStyle(): String = FaceStyle.read(FaceStyle.prefs(this@MainActivity))
        @JavascriptInterface fun talk() = later { Desk.service?.tapTalk() } // press and hold on the face
        @JavascriptInterface fun engineerCall(): Boolean = !destroyed && !revoked && Desk.service?.engineerCall() == true // false: the page asks again later
        @JavascriptInterface fun stopTalk() = later { Desk.service?.stopTalk() } // the face's Stop key
        // The phone's own long-press time and touch slop (the owner's accessibility setting changes the time). Slop in page pixels.
        @JavascriptInterface fun holdMs(): Int = ViewConfiguration.getLongPressTimeout()
        @JavascriptInterface fun holdSlop(): Float = ViewConfiguration.get(this@MainActivity).scaledTouchSlop / resources.displayMetrics.density
        // Cooking mode: a tap on a step's Start button. The phone's own timer, as a spoken "ten minute timer" sets it (1 s to 4 h; anything else is ignored).
        @JavascriptInterface fun timer(seconds: Int) = later { if (seconds in 1..14_400) Desk.service?.timer(seconds) }
        // Cooking v2: the face's whole list of cook timers (several at once), sent every time it changes. The phone beeps for each end by itself.
        @JavascriptInterface fun alarms(json: String) = later { if (json.length <= 4000) Desk.service?.cookAlarms(json) }
        // Retry on the "Camera is off" card: ask again; if Android will not ask any more, onRequestPermissionsResult opens the settings page.
        @JavascriptInterface fun stopGame() = later { watch?.stopGame("tap") } // a tap on the rock paper scissors panel, or on Close in the menu
        // The menu runs on the camera: none (muted, not allowed, off screen) and the page must not offer it.
        @JavascriptInterface fun canMenu(): Boolean = watch != null
        // Menu or back on the face. It wins over a talk: the talk ends first, which sets gameAllowed here in the same call (WakeService.state ->
        // faceFn), before the menu's start is queued for the camera's worker. So no frame can close the new menu as "busy".
        @JavascriptInterface fun toMenu() = later { openMenu() }
        @JavascriptInterface fun gameTap(cell: Int) = later { watch?.tapCell(cell) } // a tap on a square, a column, or a tile of the game menu
        // Edge Spot runs on the face page (it times the flash in screen frames); the page reports each judged round and the finished game.
        @JavascriptInterface fun edgeRound(ok: Boolean) = later { watch?.edgeRound(ok) }
        @JavascriptInterface fun edgeOver(g: Int, ms: Int, frameMs: Double, rounds: Int) = later { watch?.edgeOver(g, ms, frameMs, rounds) }
        // Join the Dots runs on the face page (the layout, the pen's line and the clock); the page reports each join or error and the finished trail.
        @JavascriptInterface fun dotsRound(ok: Boolean) = later { watch?.dotsRound(ok) }
        @JavascriptInterface fun dotsOver(g: Int, ms: Int, errors: Int, n: Int) = later { watch?.dotsOver(g, ms, errors, n) }
        // Countdown runs on the face page (the deal, the solver, the clock, his steps); the page reports each step or refused step and the finished board.
        @JavascriptInterface fun countdownRound(ok: Boolean) = later { watch?.countdownRound(ok) }
        @JavascriptInterface fun countdownOver(g: Int, off: Int, steps: Int, ms: Int) = later { watch?.countdownOver(g, off, steps, ms) }
        @JavascriptInterface fun countdownOverLate(g: Int, off: Int, steps: Int, ms: Int) = later { watch?.countdownOver(g, off, steps, ms, true) } // finished in overtime: its own name, never an overload (review P1)
        @JavascriptInterface fun retryCamera() = later { if (cameraAllowed()) startCamera() else requestPermissions(arrayOf(Manifest.permission.CAMERA), CAMERA_RETRY) }
        // Retry on the offline page: check Hub now, without waiting for the next 10 s check.
        @JavascriptInterface fun retry() = later { if (offline) { checkGen++; main.removeCallbacks(retry); check?.cancel(); retry.run() } }
    }

    companion object {
        // Paired: the token rides the first load, then the cookie. Unpaired: the plain page, as before.
        // Once the page has set its cookie, later addresses carry no token.
        fun hasCookie(p: Pairing) = CookieManager.getInstance().getCookie(p.url).let { cookieHas(it, p.token) }
        val FACE: String get() = TalkSocket.HUB + "/?desk=1"
        private const val CAMERA_RETRY = 2
        private const val CAMERA_DOCK = 3
        private const val CAMERA_PHOTO = 4
        private const val DOCKED = "docked"
        private const val HEALTH_GAP_MS = 5 * 60_000L
        private const val HEALTH_LOOP_MS = 30 * 60_000L
        private var lastHealthPost = -HEALTH_GAP_MS
        private const val DIM_BRIGHTNESS = 0.03f
        private const val SLEEP_BRIGHTNESS = 0.01f // not 0: some phones read 0 as "screen off" and a tap could not find the face
        private const val PHOTO_SIDE = 1280
        private const val PHOTO_QUALITY = 80
    }
}
