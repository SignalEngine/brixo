package app.hub.desk

// "What's this?": the photo is taken only when Hub's look message has arrived (Hub sends it after the last audio of her "3, 2, 1" line)
// AND all the audio sent so far has played. Samples, as TalkSocket counts them.
fun snapDue(lookTurn: Int?, played: Long, enqueued: Long): Boolean = lookTurn != null && enqueued > 0 && played >= enqueued

// What a local cut of her voice found: the turn that was playing and how many seconds of it he had heard.
data class Cut(val turn: Int, val seconds: Double)

// A wave cut her voice on the phone before Hub knew. Until Hub's flush for that turn (or a newer turn's first clause) arrives,
// audio still on its way for the cut turn is dropped.
class VoiceCut {
    private var turn: Int? = null
    val dropping: Boolean get() = turn != null
    fun cut(turn: Int) { this.turn = turn }
    fun onClause(turn: Int) { if (turn != this.turn) this.turn = null } // a newer turn: its audio plays
    fun onFlush(turn: Int) { if (turn == this.turn) this.turn = null }  // Hub has stopped the cut turn: nothing more of it is coming
    fun clear() { turn = null }
}

// Jarvis's own lines can say "Jarvis" (or "service", "Travis": the wake model fires on those too, measured 2026-11-16).
// Each clause of his voice is kept as where it starts in the samples queued. While one that names him plays, and for TAIL samples after it,
// a wake word heard over his voice is taken as his own.
class OwnName {
    private val starts = ArrayList<Long>()
    private val named = ArrayList<Boolean>()
    fun onClause(start: Long, text: String) { starts += start; named += NAME.containsMatchIn(text) }
    fun clear() { starts.clear(); named.clear() }
    // played: samples of his voice played so far; queued: samples queued so far (the last clause ends there).
    fun playing(played: Long, queued: Long): Boolean {
        for (i in starts.indices) {
            if (!named[i]) continue
            val end = if (i + 1 < starts.size) starts[i + 1] else queued
            if (played >= starts[i] && played <= end + TAIL) return true
        }
        return false
    }
    companion object {
        const val TAIL = 36_000L // 1.5 s of his 24 kHz voice: the wake score stays up for about a second after the word, plus the speaker's delay
        private val NAME = Regex("jarvis|brixo|service|travis", RegexOption.IGNORE_CASE)
    }
}

// What a wake word heard over Jarvis's voice came to. NO: he was not speaking, or nothing of his was playing. OWN: his own line is saying the name. CUT: his voice was cut.
enum class WakeCut { NO, OWN, CUT }

// What a talk session needs from the outside world. Pure Kotlin: no Android here, so the rules are unit tested on the JVM.
interface SessionIo {
    fun open()                 // open the talk socket; answer with onSocketOpen() or onSocketFailed()
    fun send(json: String)     // one JSON text message on the open socket
    fun close()                // close the socket; safe to call twice
    fun setState(s: String)    // a DeskState.app value for the face; the receiver reads muted, heard and ask from the session
    fun detector(on: Boolean)  // wake word detection on or off
    fun chime()                // the "I heard you" sound
    fun listen()               // send his mic to Hub now, with no face change (a quiet wake: review r1 P1, the mic was only opened by the listening face)
    fun startTimer(ms: Long)   // call onTimer() once after ms; a new timer replaces the one before
    fun face(event: String, json: String) // a page event for the face (desk-mood, desk-card), detail = json
    fun look(turn: Int)        // "what's this?": take one photo when her line has played, and send it for this turn
    fun timer(seconds: Int)    // start the phone's countdown; 0 cancels it. The phone keeps it: it outlives the session and a page reload
    fun cutVoice(): Cut?       // stop her voice on the phone right now; null when nothing of hers is queued or playing
    fun wakeWatch(on: Boolean) // listen for the wake word over his own voice (a reply is being thought of or spoken), or stop
    fun sayingName(): Boolean  // his voice is playing a clause that says his name right now, or did within the last 1.5 s
    fun beep()                 // quiet mode: the short "your answer is on the screen" sound
    fun quiet(on: Boolean)     // quiet mode changed: keep it for the next start of the app
    fun game(name: String)     // start a game on the camera and the face ("rps"); called once the talk has ended
    fun silenceRing()          // stop a timer alarm that is sounding, plain or cook, as a spoken "stop" does; nothing when none is
}

// One hands-free talk session per wake word: wake -> listening -> thinking -> speaking -> waiting.
// The detector is off from the wake until the session is over, so the robot never wakes itself.
// While he thinks or speaks, the wake word is watched for a second way (wakeWatch): heard while he speaks, it cuts him off and he listens.
// Quiet mode (Hub's 'quiet' message): replies come as cards with no voice; a turnDone marked quiet beeps once.
class DeskSession(private val io: SessionIo, muted: Boolean = false, quiet: Boolean = false, private val nowMs: () -> Long = { System.nanoTime() / 1_000_000L }) {
    var muted = muted; private set
    var quiet = quiet; private set // quiet mode: Hub shows replies and does not speak; the face shows a badge
    var heard: String? = null; private set // his words, as Hub heard them
    var ask: String? = null; private set   // a yes/no question from Hub
    var state = "waiting"; private set

    private enum class Phase { IDLE, OPENING, LIVE, NOTHING, ERROR, COOLDOWN }
    private var phase = Phase.IDLE
    val idle: Boolean get() = phase == Phase.IDLE // no talk session open: the mic test may take the microphone
    private var socketOpen = false
    private var askInTurn = false
    private var doneTurn: Int? = null
    private var cardLoading = false // Hub sent a loading card and its final card has not come yet
    private var endHeld = false     // her voice is over; the socket stays open only for that final card
    private var watching = false    // the wake word is being watched for over his voice
    private var gameAsk: String? = null // Hub named a game to start when this talk ends
    private var quietWake = false
    private var wakeStartedAt = 0L
    private var quietWakeLogged = false

    fun toggleMute() {
        muted = !muted
        if (!muted) { if (phase == Phase.IDLE) io.detector(true); return show(state) }
        io.detector(false)
        if (phase == Phase.IDLE) return show(state)
        // Muted in the middle of a session: the microphone is going off, so the session ends now and Hub is told.
        hangUp("mute")
    }

    // The Menu button or the back gesture on the face: he wants the menu, so a talk ends now (her voice stops with the socket) and the wake word
    // is listened for again. The menu may only run while the face is waiting, which this makes it before it returns.
    // A ringing timer is silenced first, talk or no talk: each of its rounds opens a talk, which would close the menu.
    fun onMenuBack() = leave("menu")

    // The face's Stop key: the same way out, and while he thinks or talks his voice is cut first, not when the socket drains.
    fun onStopTap() = leave("button", cut = state == "thinking" || state == "speaking")

    private fun leave(why: String, cut: Boolean = false) {
        io.silenceRing()
        if (phase == Phase.IDLE) return
        if (cut) io.cutVoice()
        hangUp(why)
        if (!muted) io.detector(true)
    }

    // Undocked: there is no talk in the hand. Ends any talk; a ringing timer keeps ringing and the detector stays off (the service closes the mic).
    fun onUndock() { if (phase == Phase.IDLE) return; hangUp("undock") }

    private fun hangUp(why: String) {
        if (socketOpen) io.send(end(why))
        io.close()
        rest()
    }

    fun onWake() = start(ring = false, wake = true)

    // A press and hold on the face: he asked on purpose, so the chime and the listening face come at once.
    fun onHold() = start(ring = false)

    // A game menu tile that Hub acts on; an open talk just gets its message. Russian and the moods open a talk as the wake word does (hold, then the
    // tile's message). An app tile only fetches its card (cardOnly): no chime, no listening face, no hold, so no mic; it closes when the card is in.
    private var menuDue: String? = null
    private var cardOnly = false
    fun onMenuRussian() = onMenu(RUSSIAN)
    fun onMenuEngineer() = onMenu(ENGINEER)
    // Engineer calls back: only ever a talk of its own, never a message put on one of his.
    fun onEngineerCall() { if (phase == Phase.IDLE) onMenu(ENGINEER_CALL) }
    fun onMenuApp(name: String) = onMenu("""{"type":"app","app":"$name"}""", listen = false)
    fun onMenuMood(name: String) = onMenu("""{"type":"mood","mood":"$name"}""")
    private fun onMenu(msg: String, listen: Boolean = true) {
        if (muted) return
        if (cardOnly) hangUp("menu") // a newer tile: the fetch before it has nothing more to give
        if (phase == Phase.LIVE) { endHeld = false; cardLoading = false; return io.send(msg) } // a slow card's wait must not close what it starts
        if (phase != Phase.IDLE) return
        start(ring = false, card = !listen)
        menuDue = msg
    }

    // The timer is ringing: listen with no wake word, so a shouted "stop" ends the alarm. No chime: the alarm is the sound.
    fun onRing() = start(ring = true)

    // The camera saw him wave. While Jarvis is speaking that is a stop: the sound is cut on the phone first, then Hub is told
    // (it ends the turn as a heard "stop" does and answers 'ended'). sinceSeen: ms since the wave was seen, read after the cut.
    // false: any other moment (the face waves back as before), or nothing of his was playing.
    fun onWave(sinceSeen: () -> Long): Boolean {
        if (phase != Phase.LIVE || state != "speaking") return false
        val c = io.cutVoice() ?: return false
        io.send(stop("wave", c, sinceSeen()))
        return true
    }

    // The wake word was heard over his voice. While Jarvis is speaking that cuts him off: the sound is cut on the phone first, then Hub is told
    // (it cuts the turn and keeps listening), then the chime and the listening face, as after a fresh wake word.
    // sinceHeard: ms since the frame that crossed the line, read after the cut.
    fun onWakeCut(score: Float, sinceHeard: () -> Long): WakeCut {
        if (phase != Phase.LIVE || state != "speaking") return WakeCut.NO
        if (io.sayingName()) { io.send(wakeSkip(score)); return WakeCut.OWN }
        val c = io.cutVoice() ?: return WakeCut.NO
        io.send(stop("wake", c, sinceHeard(), score))
        io.chime()
        show("listening")
        return WakeCut.CUT
    }

    private var ring = false
    private fun start(ring: Boolean, wake: Boolean = false, card: Boolean = false) {
        if (muted || phase != Phase.IDLE) return
        phase = Phase.OPENING
        this.ring = ring
        cardOnly = card
        quietWake = wake
        quietWakeLogged = false
        wakeStartedAt = nowMs()
        heard = null; ask = null // a new session: nothing from the last one
        io.detector(false)
        if (wake) io.listen()
        if (!wake && !card) {
            if (!ring) io.chime()
            show("listening")
        }
        io.open()
        io.startTimer(OPEN_MS)
    }

    fun onSocketOpen() {
        if (phase != Phase.OPENING) return
        phase = Phase.LIVE; socketOpen = true
        if (!cardOnly) io.send(if (ring) RING_HOLD else HOLD)
        menuDue?.let { menuDue = null; io.send(it) }
        if (cardOnly) { endHeld = true; io.startTimer(CARD_WAIT_MS) } // as after a reply whose slow card is still coming
    }

    // The socket failed to open, or closed.
    fun onSocketFailed() {
        socketOpen = false
        if (phase == Phase.OPENING) offline() else if (phase == Phase.LIVE) error()
    }

    // The app checks Hub itself at start and every 10 s; the offline face follows that check, never a page load.
    fun onHubBack() { if (phase == Phase.IDLE && state == "offline") show("waiting") }
    fun onHubDown() { if (phase == Phase.IDLE && state == "waiting") show("offline") } // a wake is still tried from offline

    fun onServer(msg: Map<String, Any?>) {
        val type = msg["type"]
        if (phase == Phase.NOTHING && type == "ended") return io.close() // the face keeps its "nothing heard" look until the timer
        if (phase != Phase.LIVE) return
        when (type) {
            "you" -> {
                heard = msg["text"] as? String
                if (quietWake && !heard.isNullOrBlank()) showWake("listening")
            }
            "ask" -> { ask = msg["text"] as? String; askInTurn = true }
            "asked" -> if (ask != null) { ask = null; show(state) } // the question is settled: off the face now
            "state" -> {
                val s = msg["state"]
                if (s == "thinking" || s == "speaking") {
                    if (quietWake) showWake(s as String) else show(s as String)
                } else if (s == "listening" && !quietWake) show(s as String) // listening: he cut her off
                if (s == "speaking") io.send(OVER_HOLD) // listen over her voice: he can say stop or ask something new; Hub drops her echo
            }
            "turnDone" -> { doneTurn = (msg["turn"] as? Number)?.toInt(); if (msg["quiet"] == true) io.beep() } // quiet: nothing was spoken, the answer is on the screen
            "quiet" -> { val on = msg["on"] == true; if (on != quiet) { quiet = on; io.quiet(on); show(state) } } // the face gets the badge (or loses it) now
            "nothing" -> {
                if (quietWake) {
                    closeQuietWake()
                    return
                }
                phase = Phase.NOTHING; show("nothing"); io.startTimer(NOTHING_MS)
            }
            "error" -> error()
            "game" -> gameAsk = (msg["game"] as? String)?.takeIf { GAME.matches(it) }
            "ended" -> { val g = gameAsk; io.close(); rest(); if (!muted) io.detector(true); if (g != null && !muted) io.game(g) }
            // v2: Hub picks the mood and builds the card; the face page only draws them.
            "mood" -> (msg["mood"] as? String)?.takeIf { MOOD.matches(it) }?.let { io.face("desk-mood", """{"mood":"$it"}""") }
            "look" -> (msg["turn"] as? Number)?.let { io.look(it.toInt()) }
            "show" -> {
                (msg["card"] as? String)?.let { io.face("desk-card", it) }
                if (msg["card.kind"] == "timer") (msg["card.seconds"] as? Number)?.let { io.timer(it.toInt()) }
                cardLoading = msg["final"] != true
                if (!cardLoading && endHeld) finishSession() // the card the socket was kept open for
            }
        }
    }

    // Everything Hub sent for this turn has been played.
    fun onPlaybackDrained(turn: Int) {
        if (phase != Phase.LIVE || doneTurn != turn) return
        doneTurn = null
        io.send("""{"type":"drained","turn":$turn}""")
        if (askInTurn || !cardLoading) { // keep listening for an answer or a follow-up; Hub ends the session after 6 s of quiet
            askInTurn = false
            io.send(HOLD)
            show("listening")
        } else { // a slow card (weather, a picture) is still coming: closing now would drop it and leave the dots on the face
            endHeld = true
            show("waiting")
            io.startTimer(CARD_WAIT_MS)
        }
    }

    private fun finishSession() {
        io.send(end("card"))
        io.close()
        rest()
        phase = Phase.COOLDOWN // the room is still ringing with her voice: the detector waits a moment
        io.startTimer(COOLDOWN_MS)
    }

    fun onTimer() {
        when (phase) {
            Phase.OPENING -> offline()
            Phase.LIVE -> if (endHeld) finishSession() // the final card never came
            Phase.ERROR -> { if (socketOpen) io.send(end("error")); io.close(); rest(); if (!muted) io.detector(true) }
            Phase.NOTHING -> { io.close(); rest(); if (!muted) io.detector(true) }
            Phase.COOLDOWN -> { phase = Phase.IDLE; if (!muted) io.detector(true) }
            else -> {} // a timer from a step that is already over
        }
    }

    private fun show(s: String) {
        state = s; io.setState(s)
        val watch = phase == Phase.LIVE && (s == "thinking" || s == "speaking") // from thinking on: the wake model needs about 2 s of sound before it can score
        if (watch != watching) { watching = watch; io.wakeWatch(watch) }
    }

    private fun showWake(s: String) {
        if (quietWake) {
            quietWake = false
            if (!quietWakeLogged) {
                quietWakeLogged = true
                io.send("""{"type":"devices","quietWake":"shown","afterMs":${(nowMs() - wakeStartedAt).coerceAtLeast(0)}}""")
            }
            io.chime()
        }
        show(s)
    }

    private fun closeQuietWake() {
        if (!quietWakeLogged) {
            quietWakeLogged = true
            io.send("""{"type":"devices","quietWake":"closed","afterMs":${(nowMs() - wakeStartedAt).coerceAtLeast(0)}}""")
        }
        io.close()
        rest()
        if (!muted) io.detector(true)
    }

    private fun clear() { socketOpen = false; askInTurn = false; doneTurn = null; heard = null; ask = null; cardLoading = false; endHeld = false; gameAsk = null; menuDue = null; cardOnly = false }

    // The session is over: back to waiting.
    private fun rest() { phase = Phase.IDLE; clear(); show("waiting") }

    private fun offline() {
        phase = Phase.IDLE; clear()
        show("offline")
        io.close()
        if (!muted) io.detector(true)
    }

    private fun error() {
        phase = Phase.ERROR
        show("error")
        io.startTimer(ERROR_MS)
    }

    companion object {
        const val OPEN_MS = 3000L
        const val ERROR_MS = 2000L
        const val NOTHING_MS = 1500L
        const val COOLDOWN_MS = 500L
        const val CARD_WAIT_MS = 13000L // Hub gives one card 12 s in all (CARD_BUDGET_MS in deskCards.ts), then sends its failed card
        private val MOOD = Regex("[a-z]+")
        private val GAME = Regex("[a-z]{1,12}")
        private const val HOLD = """{"type":"hold","auto":true}"""
        private const val RUSSIAN = """{"type":"russian"}"""
        private const val ENGINEER = """{"type":"engineer"}"""
        private const val ENGINEER_CALL = """{"type":"engineer","call":true}"""
        private const val OVER_HOLD = """{"type":"hold","auto":true,"over":true}"""
        private const val RING_HOLD = """{"type":"hold","auto":true,"ring":true}""" // Hub then takes "stop", "okay", "thanks" as stopping the alarm
        // why: Hub logs it, so an unexpected end can be traced (live 2026-11-16 two ends came with no reason).
        fun end(why: String) = """{"type":"end","why":"$why"}"""
        // score: the wake score when the wake word stopped him; a wave has none.
        fun stop(by: String, c: Cut, ms: Long, score: Float? = null): String {
            val s = if (score == null) "" else ",\"score\":${two(score)}"
            return """{"type":"stop","by":"$by","turn":${c.turn},"seconds":${c.seconds},"ms":$ms$s}"""
        }
        // Hub logs a 'devices' message as it is: a wake word heard while his own line said the name, so a wrong skip can be traced.
        fun wakeSkip(score: Float) = """{"type":"devices","wakeSkip":"own","score":${two(score)}}"""
        fun two(v: Float): Double = Math.round(v * 100f) / 100.0
    }
}
