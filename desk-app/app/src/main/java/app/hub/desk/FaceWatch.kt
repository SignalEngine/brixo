package app.hub.desk

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Matrix
import android.os.SystemClock
import android.util.Log
import android.view.Surface
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import com.google.mediapipe.framework.image.BitmapImageBuilder
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.core.Delegate
import com.google.mediapipe.tasks.vision.core.RunningMode
import com.google.mediapipe.tasks.vision.facedetector.FaceDetector
import com.google.mediapipe.tasks.vision.handlandmarker.HandLandmarker
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

internal fun pickRoute(name: String): String = when (name) {
    "focus", "edge", "dots", "countdown", "rps" -> "game"
    "russian" -> "russian"
    "engineer" -> "engineer" // a talk, not a card
    "lifehub" -> "undock"
    in GameMenu.MOODS -> "mood"
    in GameMenu.APPS -> "app"
    else -> "none"
}

// "Notices you": is a face in front of the robot, and on which side. Everything stays on the phone:
// each frame is looked at once by MediaPipe's face detector (BlazeFace full range, on the phone), in memory, and closed. Nothing here sends or stores a frame.
// It never starts a talk session: it only tells the face page (desk-seen, desk-away, desk-dim, desk-wake).
// It also notices movement (a coarse brightness grid, frame to frame) so a dim robot wakes when someone walks in.
// It also sees a wave and a salute (onGesture, with the frame's time so a wave stop can log its delay): while a face was seen in the last minute, about 10 frames a second go through
// the hand landmarker (MediaPipe, on the phone) and the rules in Gesture.kt. The games (RpsGame.kt, TttGame.kt, FocusGame.kt, CopyGame.kt, EdgeGame.kt, DotsGame.kt, CountdownGame.kt) and the game menu (GameMenu.kt) see the same hand frames (onGame: one JSON picture for the face page). The landmarker looks for 2 hands. Crossed arms held 0.8 s open the menu (fists together: off since 11-18); a pick in it, or a voice ask, starts a game; a game that is on owns the hand frames (10 a second; rock paper scissors every frame). Edge Spot is played by touch: the page runs it and the hand model rests while he plays. Join the Dots is drawn on the screen: the page runs it and the hand model rests while he plays. Countdown is played by touch: the page runs it and the hand model rests while he plays. Noughts and crosses and Copy Me are off the menu since 2026-11-24: nothing starts them (their code goes in the prune build). Nothing else starts a game: 3 pumps and fists with thumbs do nothing from idle. The wave and the salute get one hand (primaryHand).
// onStats: every REPORT_FRAMES frames looked at, how many had a face, then how many hand frames had a hand and how many waves and salutes
// fired (sent to Hub's log, so a blind camera or a false wave shows up there).
// It also knows who it is (onWho), when faces are enrolled: on up to 4 face frames of a visit, the frame goes through FaceEmbed
// (on the phone) and the Who rules in FaceId.kt. Only the print is compared; the frame is closed like any other.
class FaceWatch(
    private val context: Context,
    people: List<Person> = emptyList(),
    private val onWho: (WhoDecision) -> Unit = {},
    private val onStats: (Int, Int, Int, Int, Int) -> Unit = { _, _, _, _, _ -> },
    private val onGesture: (GestureKind, Long) -> Unit = { _, _ -> },
    private val onClip: (String) -> Unit = {},
    private val onGame: (String) -> Unit = {},
    private val onEvent: (PresenceEvent) -> Unit,
) {
    private val presence = Presence()
    private val who = Who(people)
    private var embed: FaceEmbed? = null // made on the worker, the first time a face needs a name
    private val rules = GestureRules()
    private val game = RpsGame(clip = { frames, label -> onClip(clipJson(frames, null, null, label)) }, emit = { json -> onGame(json) })
    @Volatile var gameAllowed = false // set by MainActivity: Jarvis is waiting and not muted
    private val ttt = TttGame(clip = { frames, label -> onClip(clipJson(frames, null, null, label)) }, emit = { json -> onGame(json) })
    private val focus = FocusGame(clip = { frames, label -> onClip(clipJson(frames, null, null, label)) }, emit = { json -> onGame(json) })
    private val bestPrefs = context.getSharedPreferences("copy-me", Context.MODE_PRIVATE)
    private val copy = CopyGame(best = { bestPrefs.getInt("best", 0) }, onOver = { span -> if (span > bestPrefs.getInt("best", 0)) bestPrefs.edit().putInt("best", span).apply() }, sound = { k -> Desk.service?.let { if (k == "tick") it.beep() else it.chime() } }, emit = { json -> onGame(json) })
    private val edgePrefs = context.getSharedPreferences("edge-spot", Context.MODE_PRIVATE)
    private val edge = EdgeGame(get = { k -> edgePrefs.getInt(k, 0) }, put = { k, v -> edgePrefs.edit().putInt(k, v).apply() }, sound = { Desk.service?.chime() }, emit = { json -> onGame(json) })
    private val dotsPrefs = context.getSharedPreferences("join-dots", Context.MODE_PRIVATE)
    private val dots = DotsGame(best = { dotsPrefs.getInt("best", 0) }, onOver = { ms -> val b = dotsPrefs.getInt("best", 0); if (b == 0 || ms < b) dotsPrefs.edit().putInt("best", ms).apply() }, sound = { k -> Desk.service?.let { if (k == "beep") it.beep() else it.chime() } }, emit = { json -> onGame(json) })
    private val countdownPrefs = context.getSharedPreferences("countdown", Context.MODE_PRIVATE)
    private val countdown = CountdownGame(get = { k -> countdownPrefs.getInt(k, 0) }, put = { k, v -> countdownPrefs.edit().putInt(k, v).apply() }, today = { java.time.LocalDate.now(java.time.ZoneId.of("Europe/London")).toEpochDay().toInt() }, seed = { kotlin.random.Random.nextInt(1, Int.MAX_VALUE) }, sound = { k -> Desk.service?.let { if (k == "beep") it.beep() else it.chime() } }, emit = { json -> onGame(json) })
    private val menu = GameMenu(clip = { frames, label -> onClip(clipJson(frames, null, null, label)) }, near = { note -> Log.i(TalkSocket.TAG, note) }, pick = { name, now -> startPicked(name, now) }, emit = { json -> onGame(json) }, features = { Features.saved(context).also { Features.menuOpened() } })
    @Volatile private var tall = true // the hand pass's picture is upright (taller than wide): the menu's tiles are stacked
    private fun startPicked(name: String, now: Long, by: String = "menu") {
        when (pickRoute(name)) {
            "game" -> when (name) {
                "focus" -> focus.start(by, now)
                "edge" -> edge.start(by, now)
                "dots" -> dots.start(by, now)
                "countdown" -> countdown.start(by, now)
                "rps" -> game.start(by, now)
            }
            "russian" -> Desk.service?.menuRussian()
            "engineer" -> Desk.service?.menuEngineer()
            "undock" -> Desk.undock?.invoke()
            "mood" -> Desk.service?.menuMood(name)
            "app" -> Desk.service?.menuApp(name)
        }
    }
    // Thumbs up = play again: on a game's result picture it starts the next game; for AGAIN_MS after a game ended by itself (rps, ttt) it
    // starts that game again. Read on every hand pass while a game is on or has just ended.
    private val thumbs = ThumbUpHold()
    private var lastGame = ""; private var endedAt = -1L
    private fun ended(name: String, now: Long) { menu.rest(now); lastGame = name; endedAt = now; thumbs.reset() }
    private var primary: HandFrame? = null // the one hand the wave, the salute and rock paper scissors had on the last hand frame
    private var passes = 0; private var passMs = 0L; private var passMax = 0L; private var pairs = 0 // the hand pass's cost, logged with the stats
    private var landmarker: HandLandmarker? = null // made on the worker, the first time a hand frame is due
    private var handFailed = false                 // it could not be made: never tried again, the face watch goes on
    private var lastFaceMs = -1L                   // when a face was last in a frame
    private var browY = 0f                         // his brow's y as a fraction of the upright frame's height, from the last face
    private var browMs = -1L                       // when browY was seen
    private var finder: FaceDetector? = null // made on the worker, the first time a face pass runs
    private var finderFailed = false        // it could not be made: no faces this camera session, logged once
    @Volatile var faceScore = 0f            // the detector's score for the last face found, sent with desk-seen so Hub's log shows it
    private var faceAtX = 0f; private var faceAtY = 0f // the detector's face (between the eyes), as fractions of the upright frame: the name pass names this face
    private var lastHandMs = 0L
    private var hands = 0
    private var waves = 0
    private var salutes = 0
    private val clip = ArrayDeque<HandFrame>() // the hand frames of the hand now in view, for onClip
    private var lastClipMs = 0L
    private val motion = Motion()
    private var moved = false // set by faceX from the same small frame
    private var frames = 0
    private var faces = 0
    private val worker: ExecutorService = Executors.newSingleThreadExecutor()
    private var lastMs = 0L

    // The use case MainActivity binds to the front camera while the face is on screen.
    val analysis: ImageAnalysis = ImageAnalysis.Builder()
        .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
        .setOutputImageFormat(ImageAnalysis.OUTPUT_IMAGE_FORMAT_RGBA_8888)
        .build().also { it.setAnalyzer(worker, ::analyze) }

    fun stop() { analysis.clearAnalyzer(); worker.execute { val now = SystemClock.elapsedRealtime(); game.stop("camera", now); ttt.stop("camera", now); focus.stop("camera", now); copy.stop("camera", now); edge.stop("camera", now); dots.stop("camera", now); countdown.stop("camera", now); menu.stop("camera", now); landmarker?.close(); landmarker = null; finder?.close(); finder = null; embed?.close(); embed = null }; worker.shutdown() }
    // "Jarvis, rock paper scissors" / "focus game" / "games" (main thread): it starts on the worker, where the hand frames are.
    // One game at a time. "menu" opens the game menu when nothing is on; a game asked for by voice takes an open menu's place.
    fun startGame(name: String, by: String) = onWorker {
        val now = SystemClock.elapsedRealtime()
        if (game.on || ttt.on || focus.on || copy.on || edge.on || dots.on || countdown.on) return@onWorker
        if (name == "menu") { if (!menu.on) { clip.clear(); rules.onFrame(null, null); menu.start(by, now, tall) }; return@onWorker }
        menu.stop("voice", now); clip.clear(); rules.onFrame(null, null)
        if (name != "menu" && name !in GameMenu.GAMES && name !in GameMenu.MOODS.filter { it != "back" }) return@onWorker // a game that is off the menu (ttt, copy) or an unknown name starts nothing
        startPicked(name, now, by)
    }
    fun stopGame(why: String) = onWorker { val now = SystemClock.elapsedRealtime(); if (halt(why, now)) menu.rest(now) }
    // The Menu button: whatever is on (or just over) stops, and the menu opens at once, with no rest gap.
    fun toMenu() = onWorker { val now = SystemClock.elapsedRealtime(); halt("menu", now); clip.clear(); rules.onFrame(null, null); menu.start("back", now, tall) }
    private fun halt(why: String, now: Long): Boolean { endedAt = -1L; val was = game.on || ttt.on || focus.on || copy.on || edge.on || dots.on || countdown.on; game.stop(why, now); ttt.stop(why, now); focus.stop(why, now); copy.stop(why, now); edge.stop(why, now); dots.stop(why, now); countdown.stop(why, now); menu.stop(why, now); return was }
    // A tap on a square of the noughts and crosses board, a column of connect 4 or a tile of the menu (only the one that is on takes it).
    fun tapCell(cell: Int) = onWorker { val now = SystemClock.elapsedRealtime(); ttt.tap(cell, now); focus.tap(cell, now); edge.tap(now); dots.touch(cell, now); countdown.touch(cell, now); menu.tap(cell, now) }
    // Edge Spot's page reports: a judged round (right: the chime) and the finished game's score.
    fun edgeRound(ok: Boolean) = onWorker { edge.round(ok, SystemClock.elapsedRealtime()) }
    fun edgeOver(g: Int, ms: Int, frameMs: Double, rounds: Int) = onWorker { edge.over(g, ms, frameMs, rounds, SystemClock.elapsedRealtime()) }
    // Join the Dots' page reports: a join or an error (an error: the beep) and the finished trail's time, errors and circles joined.
    fun dotsRound(ok: Boolean) = onWorker { dots.round(ok, SystemClock.elapsedRealtime()) }
    fun dotsOver(g: Int, ms: Int, errors: Int, n: Int) = onWorker { dots.over(g, ms, errors, n, SystemClock.elapsedRealtime()) }
    // Countdown's page reports: a step or a refused step (refused: the beep) and the finished board.
    fun countdownRound(ok: Boolean) = onWorker { countdown.round(ok, SystemClock.elapsedRealtime()) }
    fun countdownOver(g: Int, off: Int, steps: Int, ms: Int, late: Boolean = false) = onWorker { countdown.over(g, off, steps, ms, SystemClock.elapsedRealtime(), late) }
    // The picture now, for a face page that has just loaded. null: no game and no menu.
    fun gamePicture(): String? = game.currentPicture() ?: ttt.currentPicture() ?: focus.currentPicture() ?: copy.currentPicture() ?: edge.currentPicture() ?: dots.currentPicture() ?: countdown.currentPicture() ?: menu.currentPicture()
    private fun onWorker(fn: () -> Unit) { try { worker.execute(fn) } catch (_: java.util.concurrent.RejectedExecutionException) {} } // the camera has stopped

    private fun analyze(image: ImageProxy) {
        try {
            val now = SystemClock.elapsedRealtime()
            if (now - lastMs >= FRAME_MS) { // the face pass: at most one frame a second
                lastMs = now
                val x = faceX(image)
                frames++; if (x != null) { faces++; lastFaceMs = now; browMs = now }
                if (frames >= REPORT_FRAMES) {
                    onStats(frames, faces, hands, waves, salutes)
                    if (passes > 0) Log.i(TalkSocket.TAG, "hand pass: $passes frames, avg ${passMs / passes} ms, max $passMax ms, $pairs with two hands")
                    frames = 0; faces = 0; hands = 0; waves = 0; salutes = 0; passes = 0; passMs = 0L; passMax = 0L; pairs = 0
                }
                if (x != null && who.open) identify(image) // before the event, so a Seen on this frame already knows who
                val ev = presence.onFrame(x, now, moved)
                if (ev == PresenceEvent.Away) who.reset() // the next face is a new visit
                ev?.let(onEvent)
            }
            // the hand pass: only while he is there or a game or the menu is on, at most one frame every HAND_MS. Rock paper scissors: every frame.
            val due = now - lastHandMs >= HAND_MS
            // Edge Spot is played by touch and its flash is timed in screen frames on the face page: while he plays, the hand model rests (it would
            // only take time from the page) and the clock alone drives the game. Its game-over picture runs the hand pass again, for the thumbs up.
            if (edge.playing) { if (due) { lastHandMs = now; edge.onTick(now, gameAllowed); if (!edge.on) ended("edge", now) } }
            // Join the Dots is drawn with a pen at up to 120 samples a second: while he plays, the hand model rests here too. Its result picture runs the hand pass again, for the thumbs up.
            else if (dots.playing) { if (due) { lastHandMs = now; dots.onTick(now, gameAllowed); if (!dots.on) ended("dots", now) } }
            // Countdown is played by touch and its page solves the board: while he plays, the hand model rests here too. Its result picture runs the hand pass again, for the thumbs up.
            else if (countdown.playing) { if (due) { lastHandMs = now; countdown.onTick(now, gameAllowed); if (!countdown.on) ended("countdown", now) } }
            else if (game.on || (due && (ttt.on || focus.on || copy.on || edge.on || dots.on || countdown.on || menu.on || (lastFaceMs >= 0 && now - lastFaceMs <= FACE_KEEP_MS)))) { lastHandMs = now; hand(image, now) }
        } catch (e: Exception) {
            Log.e(TalkSocket.TAG, "face watch frame failed", e)
        } finally {
            image.close() // every frame, looked at or not
        }
    }

    // His face's place across the frame as the FACE sees it: -1 = to the face's left edge of the screen, 1 = right. null = no face.
    private fun faceX(image: ImageProxy): Float? {
        val full = image.toBitmap()
        val turn = image.imageInfo.rotationDegrees
        val upright = if (turn % 180 == 0) full.width else full.height
        val m = Matrix().apply { postRotate(turn.toFloat()); val s = WIDTH.toFloat() / upright; postScale(s, s) }
        val small = Bitmap.createBitmap(full, 0, 0, full.width, full.height, m, true)
        moved = small.width * small.height > 0 && IntArray(small.width * small.height).let { px -> small.getPixels(px, 0, small.width, 0, 0, small.width, small.height); motion.moved(px, small.width, small.height) }
        try {
            val fd = faceFinder() ?: return null
            // the biggest face: the one nearest the robot (BlazeFace keypoints 0 and 1 are the eyes, fractions of the frame)
            val face = fd.detect(BitmapImageBuilder(small).build()).detections().maxByOrNull { it.boundingBox().width() * it.boundingBox().height() } ?: return null
            val kp = face.keypoints().orElse(null)?.takeIf { it.size >= 2 } ?: return null
            val spot = faceSpot(kp[0].x(), kp[0].y(), kp[1].x(), kp[1].y(), small.width, small.height)
            faceScore = face.categories().firstOrNull()?.score() ?: 0f
            browY = spot.browY; faceAtX = spot.atX; faceAtY = spot.atY
            return spot.x
        } finally {
            if (small !== full) small.recycle(); full.recycle()
        }
    }

    private fun faceFinder(): FaceDetector? {
        if (finder == null && !finderFailed) {
            try {
                // full range: at a desk his face is ~40 px of the 320 px frame, where short range finds only ~half (tools/face/scale.py).
                // IMAGE mode: one frame a second, so there is nothing to track between frames
                finder = FaceDetector.createFromOptions(context, FaceDetector.FaceDetectorOptions.builder()
                    .setBaseOptions(BaseOptions.builder().setModelAssetPath("blaze_face_full_range.tflite").setDelegate(Delegate.CPU).build())
                    .setRunningMode(RunningMode.IMAGE).setMinDetectionConfidence(MIN_CONFIDENCE).build())
            } catch (e: Throwable) { finderFailed = true; Log.e(TalkSocket.TAG, "face detector not started", e) } // the camera stats then show 0 faces
        }
        return finder
    }

    // One try at a name for the face on this frame. A model that cannot start turns face ID off for this camera session (WhoDecision.Off).
    private fun identify(image: ImageProxy) {
        val now = SystemClock.elapsedRealtime()
        if (now < idRetryAt) return
        if (embed == null) {
            try { embed = FaceEmbed(context) } catch (e: Throwable) { // tried again after ID_RETRY_MS (11-22: one failed start left face ID off all evening)
                Log.e(TalkSocket.TAG, "face id not started", e)
                idRetryAt = now + ID_RETRY_MS
                if (!idOffSent) { idOffSent = true; onWho(WhoDecision.Off("model did not start: ${e.javaClass.simpleName} ${e.message ?: ""}".take(120))) }
                return
            }
        }
        val e = embed ?: return
        image.planes[0].buffer.rewind() // the face pass has read this frame already
        val full = image.toBitmap()
        val turn = image.imageInfo.rotationDegrees
        val upright = if (turn % 180 == 0) full.width else full.height
        val m = Matrix().apply { postRotate(turn.toFloat()); val s = minOf(1f, ID_WIDTH.toFloat() / upright); postScale(s, s) }
        val frame = Bitmap.createBitmap(full, 0, 0, full.width, full.height, m, true)
        try {
            // a model error on one frame counts as a try with no print, so the visit still gets a decision
            val shot = try { e.shot(frame, faceAtX, faceAtY) } catch (t: Exception) { Log.e(TalkSocket.TAG, "face id frame failed", t); null }
            shot?.crop?.recycle()
            who.onTry(shot?.print)?.let(onWho)
        } finally {
            if (frame !== full) frame.recycle(); full.recycle()
        }
    }
    private var idRetryAt = 0L
    private var idOffSent = false // Off is reported once a camera session

    private fun handLandmarker(): HandLandmarker? {
        if (landmarker == null && !handFailed) {
            try {
                landmarker = HandLandmarker.createFromOptions(context, HandLandmarker.HandLandmarkerOptions.builder()
                    .setBaseOptions(BaseOptions.builder().setModelAssetPath("hand_landmarker.task").setDelegate(Delegate.CPU).build())
                    .setRunningMode(RunningMode.VIDEO).setNumHands(2).build())
            } catch (e: Throwable) { // a missing model or native library: logged once, the robot works without gestures
                handFailed = true
                Log.e(TalkSocket.TAG, "hand landmarker not started", e)
            }
        }
        return landmarker
    }

    // One frame through the hand landmarker (up to 2 hands), then the games and the gesture rules. Image x is kept as it is (not mirrored): the rules only use relative motion.
    private fun hand(image: ImageProxy, now: Long) {
        val lm = handLandmarker() ?: run { game.fail(now); ttt.fail(now); focus.fail(now); copy.fail(now); edge.fail(now); dots.fail(now); countdown.fail(now); menu.fail(now); return } // no hand model: a voice-started game says so and ends
        image.planes[0].buffer.rewind() // the face pass may have read this frame already
        val full = image.toBitmap()
        val turn = image.imageInfo.rotationDegrees
        val upright = if (turn % 180 == 0) full.width else full.height
        val m = Matrix().apply { postRotate(turn.toFloat()); val s = HAND_WIDTH.toFloat() / upright; postScale(s, s) }
        val small = Bitmap.createBitmap(full, 0, 0, full.width, full.height, m, true)
        try {
            val t0 = SystemClock.elapsedRealtime()
            val found = lm.detectForVideo(BitmapImageBuilder(small).build(), now).landmarks()
            val took = SystemClock.elapsedRealtime() - t0
            passes++; passMs += took; if (took > passMax) passMax = took
            // x is scaled to the same unit as y (fractions of the frame's height), so angles and hand sizes are true on a non-square frame
            val ar = small.width.toFloat() / small.height
            val all = found.filter { it.size >= 21 }.take(2).map { h -> HandFrame(now, h.map { p -> Pt(p.x() * ar, p.y()) }) }
            if (all.size == 2) pairs++
            // the wave, the salute and rock paper scissors see one hand: the only one in view, or the one they had on the last frame
            val frame = primaryHand(all, primary?.takeIf { now - it.ms <= PRIMARY_KEEP_MS })
            if (frame != null) { primary = frame; hands++ }
            // both passes turn the frame upright, so a y fraction of the height means the same place in each
            val brow = browY.takeIf { browMs >= 0 && now - browMs <= BROW_KEEP_MS }
            tall = small.height > small.width
            // a game that is on owns the hands: no menu, no wave, no salute, no idle clip. When it ends, the menu rests 3 s.
            val anyOn = ttt.on || focus.on || game.on || copy.on || edge.on || dots.on || countdown.on
            if (gameAllowed && (anyOn || (endedAt >= 0 && now - endedAt <= AGAIN_MS)) && thumbs.onFrame(all, now)) {
                if (ttt.again(now) || focus.again(now) || game.again(now) || copy.again(now) || edge.again(now) || dots.again(now) || countdown.again(now)) return
                if (!anyOn && lastGame.isNotEmpty()) { endedAt = -1L; clip.clear(); rules.onFrame(null, null); startPicked(lastGame, now, "again"); return }
            }
            if (ttt.on) { ttt.onFrame(all, now, gameAllowed); if (!ttt.on) ended("ttt", now); return }
            if (focus.on) { focus.onFrame(all, now, gameAllowed); if (!focus.on) menu.rest(now); return } // a break that ended is over: no again
            if (game.on) { game.onFrame(frame, now, gameAllowed); if (!game.on) ended("rps", now); return }
            if (copy.on) { copy.onFrame(frame, now, gameAllowed); if (!copy.on) ended("copy", now); return }
            if (edge.on) { edge.onTick(now, gameAllowed); if (!edge.on) ended("edge", now); return }
            if (dots.on) { dots.onTick(now, gameAllowed); if (!dots.on) ended("dots", now); return }
            if (countdown.on) { countdown.onTick(now, gameAllowed); if (!countdown.on) ended("countdown", now); return }
            // no game: the menu. Two fists together held 1 s open it; while it is open it owns the hands; a pick starts the game on this frame.
            // Fists being held are not a wave, a salute or an idle clip.
            menu.onFrame(all, now, gameAllowed, brow, tall)
            if (menu.on || menu.starting || game.on || ttt.on || focus.on || copy.on || edge.on || dots.on || countdown.on) { clip.clear(); rules.onFrame(null, null); return }
            record(frame, brow, now)
            val kind = rules.onFrame(frame, brow) ?: return
            if (kind == GestureKind.WAVE) waves++ else salutes++
            // a fired clip goes now, while the buffer still holds the wave or salute (a hand held still after it would push it out)
            lastClipMs = now; onClip(clipJson(clip, brow, kind)); clip.clear()
            onGesture(kind, now)
        } finally {
            if (small !== full) small.recycle(); full.recycle()
        }
    }

    // The hand's points (numbers only, never a picture), sent to Hub's log the moment a wave or salute fires, or when a hand that was in view for CLIP_MIN frames leaves,
    // so the wave and salute rules can be tuned on his real hand. At most one clip every CLIP_GAP_MS, the last CLIP_MAX frames.
    private fun record(frame: HandFrame?, brow: Float?, now: Long) {
        if (frame != null) { clip.addLast(frame); if (clip.size > CLIP_MAX) clip.removeFirst(); return }
        if (clip.size >= CLIP_MIN && now - lastClipMs >= CLIP_GAP_MS) { lastClipMs = now; onClip(clipJson(clip, brow, null)) } // a hand that fired nothing
        clip.clear()
    }

    companion object {
        private const val CLIP_MIN = 8
        const val AGAIN_MS = 10_000L // a thumbs up this soon after a game ended by itself starts it again
        private const val CLIP_MAX = 40
        private const val CLIP_GAP_MS = 5000L
        private const val FRAME_MS = 1000L
        private const val ID_RETRY_MS = 30_000L
        private const val HAND_MS = 50L // Robin 11-22: as fast as the phone allows (~14 a second measured in games, uncapped)
        private const val HAND_WIDTH = 480
        private const val FACE_KEEP_MS = 60_000L
        private const val WIDTH = 320
        private const val ID_WIDTH = 720 // the name pass looks at a bigger frame than the 320 px face pass: a face at a desk is then ~150 px wide
        private const val MIN_CONFIDENCE = 0.5f // MediaPipe's default, and FaceEmbed's
        private const val BROW_KEEP_MS = 5000L // an older brow is not used: he may have moved
        private const val REPORT_FRAMES = 60
        private const val PRIMARY_KEEP_MS = 300L
    }
}

class FaceSpot(val x: Float, val browY: Float, val atX: Float, val atY: Float)

// The two eyes (fractions of a w x h upright frame) -> x: -1 = the face's left edge of the screen, 1 = right (the front camera is not
// mirrored: his place on the left of the frame is the right of the screen as he sees it); browY: his brow, a little above the eyes, as a
// fraction of the height; atX/atY: the point between the eyes, fractions of the frame (the name pass names the face nearest it).
fun faceSpot(ax: Float, ay: Float, bx: Float, by: Float, w: Int, h: Int, browK: Float = 0.5f): FaceSpot {
    val midX = (ax + bx) / 2f; val midY = (ay + by) / 2f
    val eyesPx = kotlin.math.hypot((bx - ax) * w, (by - ay) * h)
    return FaceSpot((1f - 2f * midX).coerceIn(-1f, 1f), midY - browK * eyesPx / h, midX, midY)
}

// {"brow":0.31,"fired":"wave","frames":[[ms, x0, y0, ... x20, y20], ...]}: ms from the clip's first frame, points to 3 places.
// label: "pump" (the pumps that started a game) or "rps" (the frames a throw was read from) in place of fired. "ttt": noughts and crosses (older clips also carry the old start labels: crossed arms, fists with thumbs), "c4" (the pointing hand of one disc). "drop" (the frames of a count that was dropped in a game), "count" (the frames of a count that reached 3). "fists" (the two fists that opened the game menu), "menu" (the pointing hand of a pick).
fun clipJson(clip: List<HandFrame>, brow: Float?, fired: GestureKind?, label: String? = null): String {
    val t0 = clip.firstOrNull()?.ms ?: 0L
    fun r(v: Float) = String.format(java.util.Locale.ROOT, "%.3f", v)
    val frames = clip.joinToString(",") { f -> "[" + (listOf((f.ms - t0).toString()) + f.pts.flatMap { listOf(r(it.x), r(it.y)) }).joinToString(",") + "]" }
    return """{"brow":${brow?.let(::r) ?: "null"},"fired":${(label ?: fired?.name?.lowercase())?.let { "\"$it\"" } ?: "null"},"frames":[$frames]}"""
}

// The camera's target rotation for the display's: CameraX counts in the same Surface.ROTATION_* steps. No display = upright.
internal fun cameraRotation(display: Int?): Int = display ?: Surface.ROTATION_0
