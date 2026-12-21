package app.hub.desk

import kotlin.random.Random

// Copy Me: a hand-shape memory game (Simon / Corsi span). Jarvis shows a row of shapes (rock, paper, scissors: the shapes the reader reads
// right, see CopyShapeTest; point was dropped, no labelled frames), Robin copies them in order, each won round adds one shape. Two misses at one
// length end the game; the score is the longest row he copied. Pure Kotlin, driven by hand frames and the clock: FaceWatch calls onFrame for
// every hand frame. Every change goes out through emit as one JSON picture for the face page ('desk-game', logged by Hub).
//
// The states:
//   IDLE       no game. A pick in the game menu or a voice ask calls start.
//   READY      "Watch me / Copy in order" (first round, INTRO_MS), else "Ready" (READY_MS), then SHOW.
//   SHOW       each shape for SHOW_MS with GAP_MS between. No hand input is counted. There is no replay (it is a memory test).
//   TURN       he copies. Per shape: a read window of WINDOW_MS opens when a shape is first seen (a hand already up when the turn begins, or the
//              shape just counted, counts again only after the hand has changed or been away LEAVE_MS). Majority read (readThrow); no majority =
//              "Hold it steady", no penalty. A wrong shape, or TIMEOUT_MS with no counted shape, is a miss. The dots dim over the last DIM_MS.
//   WON        "N shapes next", WON_MS, then READY.
//   MISS       what he showed and what was expected (MISS_MS), the whole sequence once, then (first miss) a NEW row of the same length, or OVER.
//   OVER       "N shapes", best, 10 s then IDLE. A thumbs up (FaceWatch) starts again.
//   CANCELLED  "Game stopped", 2.5 s, then IDLE.
class CopyGame(
    private val rand: Random = Random.Default,
    private val best: () -> Int = { 0 },        // his best so far (before this game)
    private val onOver: (Int) -> Unit = {},     // the span of a finished game (saved by the caller)
    private val sound: (String) -> Unit = {},     // a sound: "chime" (ready, round won, new shapes, hold it steady) or "tick" (the dots start to dim)
    private val emit: (String) -> Unit,
) {
    private enum class S { IDLE, READY, SHOW, TURN, WON, MISS, OVER, CANCELLED }
    @Volatile private var s = S.IDLE
    private var by = ""; private var first = false
    private var len = START_LEN; private var tries = 0   // misses at this length
    private var span = 0                                  // longest row copied this game
    private var seq: List<Shape> = emptyList()
    private var intro = true
    private var phaseAt = 0L          // when the current state began
    private var shown = -2            // SHOW / MISS replay: the last step sent
    private var n = 0                 // TURN: shapes counted
    private var armed = false; private var blocked: Shape? = null
    private var lastShape: Shape? = null; private var absentFrom = -1L
    private var cue = false           // TURN: show "Hand down" (a shape was just counted)
    private var winAt = -1L; private val win = ArrayList<HandFrame>()
    private var countedAt = 0L        // TURN: the turn began or the last shape counted
    private var dimmed = false
    private var handAt = 0L
    private var readAs: Shape? = null; private var expected: Shape? = null
    private var cancelWhy = ""
    @Volatile private var picture: String? = null
    val on: Boolean get() = s != S.IDLE
    fun currentPicture(): String? = picture

    fun start(by: String, now: Long) { if (s == S.IDLE) begin(by, now) }
    fun stop(why: String, now: Long) { if (s != S.IDLE) off(why, now) }
    // A thumbs up on the game-over picture: a new game at once.
    fun again(now: Long): Boolean { if (s != S.OVER) return false; begin("again", now); return true }
    fun fail(now: Long) { if (s == S.CANCELLED) { if (now >= phaseAt + CANCELLED_MS) off(cancelWhy, now) } else if (s != S.IDLE) cancel("camera", now) }

    fun onFrame(f: HandFrame?, now: Long, allowed: Boolean) {
        if (s == S.IDLE) return
        if (!allowed) return off("busy", now)
        if (f != null) { handAt = now; absentFrom = -1L } else if (absentFrom < 0) absentFrom = now
        val shape = f?.let(::shapeOf)
        when (s) {
            S.READY -> if (now - phaseAt >= if (intro) INTRO_MS else READY_MS) { intro = false; s = S.SHOW; phaseAt = now; shown = -2; show(now) }
            S.SHOW -> show(now)
            S.TURN -> turn(f, shape, now)
            S.WON -> if (now - phaseAt >= WON_MS) ready(now)
            S.MISS -> missing(now)
            S.OVER -> if (now - phaseAt >= OVER_MS) off("done", now)
            S.CANCELLED -> if (now >= phaseAt + CANCELLED_MS) off(cancelWhy, now)
            S.IDLE -> {}
        }
        if (shape != null || f == null) lastShape = shape
        if (s != S.OVER && s != S.CANCELLED && s != S.IDLE && now - handAt >= HAND_GONE_MS) cancel("hand", now)
    }

    private fun begin(by: String, now: Long) {
        this.by = by; first = true; len = START_LEN; tries = 0; span = 0; intro = true; handAt = now
        ready(now)
    }
    private fun ready(now: Long) {
        seq = List(len) { Shape.entries[rand.nextInt(Shape.entries.size)] }
        s = S.READY; phaseAt = now
        send("ready", now)
    }

    // SHOW and the replay in MISS: step k of the timeline is shape k/2 on even k... shape i shows in [i * STEP, i * STEP + SHOW_MS), then a gap.
    private fun step(now: Long): Int = ((now - phaseAt) / (SHOW_MS + GAP_MS)).toInt().let { i -> if ((now - phaseAt) % (SHOW_MS + GAP_MS) < SHOW_MS) i * 2 else i * 2 + 1 }
    private fun show(now: Long) {
        val k = step(now)
        if (k >= seq.size * 2 - 1 && now - phaseAt >= seq.size * (SHOW_MS + GAP_MS) - GAP_MS) return startTurn(now)
        if (k != shown) { shown = k; send("show", now, i = if (k % 2 == 0) k / 2 else -1) }
    }

    private fun startTurn(now: Long) {
        s = S.TURN; phaseAt = now; n = 0; cue = false; winAt = -1L; win.clear(); countedAt = now; dimmed = false; readAs = null
        blocked = lastShape; armed = blocked == null // a hand already up counts only after it has changed or left
        send("turn", now)
    }

    private fun turn(f: HandFrame?, shape: Shape?, now: Long) {
        if (!armed) {
            if ((absentFrom >= 0 && now - absentFrom >= LEAVE_MS) || (shape != null && shape != blocked)) {
                armed = true
                if (cue) { cue = false; readAs = null; send("turn", now) } // the hand went down: the "Hand down" cue and the old shape go (review P2)
            }
        }
        if (winAt >= 0) {
            f?.let { win.add(it) }
            if (now - winAt >= WINDOW_MS || (absentFrom >= 0 && now - absentFrom >= LEAVE_MS)) return judge(now)
        } else if (armed && shape != null) { winAt = now; win.clear(); win.add(f!!) }
        val idle = now - countedAt
        if (idle >= TIMEOUT_MS) return miss(null, now)
        if (!dimmed && idle >= TIMEOUT_MS - DIM_MS) { dimmed = true; send("turn", now, tick = true) }
    }

    private fun judge(now: Long) {
        val read = readThrow(win).shape
        winAt = -1L; win.clear()
        if (read == null) { armed = true; send("turn", now, steady = true); return } // no majority: no penalty, look again
        readAs = read
        if (read != seq[n]) return miss(read, now)
        n++; countedAt = now; dimmed = false; cue = true; armed = false; blocked = read
        if (n == seq.size) return won(now)
        send("turn", now)
    }

    private fun won(now: Long) {
        span = len; len++; tries = 0
        s = S.WON; phaseAt = now
        send("won", now)
    }

    private fun miss(read: Shape?, now: Long) {
        readAs = read; expected = seq.getOrNull(n); tries++
        s = S.MISS; phaseAt = now; shown = -2
        send("miss", now, ph = "read")
    }

    private fun missing(now: Long) {
        val t = now - phaseAt
        if (t < MISS_MS) return
        val rep = t - MISS_MS
        if (rep < seq.size * (SHOW_MS + GAP_MS) - GAP_MS) {
            val k = ((rep) / (SHOW_MS + GAP_MS)).toInt().let { i -> if (rep % (SHOW_MS + GAP_MS) < SHOW_MS) i * 2 else i * 2 + 1 }
            if (k != shown) { shown = k; send("miss", now, ph = "seq", i = if (k % 2 == 0) k / 2 else -1) }
            return
        }
        if (tries >= MAX_TRIES) return over(now)
        // first miss: a new row of the same length (Corsi rule), "New shapes" + the ready chime
        if (shown != -3) { shown = -3; seq = List(len) { Shape.entries[rand.nextInt(Shape.entries.size)] }; send("miss", now, ph = "new"); return }
        if (rep >= seq.size * (SHOW_MS + GAP_MS) - GAP_MS + NEW_MS) { s = S.SHOW; phaseAt = now; shown = -2; show(now) }
    }

    private fun over(now: Long) {
        s = S.OVER; phaseAt = now
        val prev = best()
        send("over", now, best = maxOf(prev, span), newBest = span > prev)
        onOver(span)
    }

    private fun cancel(why: String, now: Long) { s = S.CANCELLED; cancelWhy = why; phaseAt = now; send("cancelled", now, why = why) }
    private fun off(why: String, now: Long) { send("off", now, why = why); s = S.IDLE }

    // Field order is fixed: game, state, len, n, i, seq, read, exp, down, dim, steady, tick, ph, left, span, best, new, by, why, at.
    // len: the row's length; n: shapes counted; i: the shape showing (-1 a gap); seq: the row (only when the face may show it: show at i, miss);
    // read, exp: the shape he showed and the one expected (miss); down: "Hand down" cue; dim: the last DIM_MS of the wait; steady: "Hold it steady"
    // (one picture); tick: the dim has just started; ph: miss phase (read, seq, new); left: tries left at this length; span, best, new: game over.
    private fun send(state: String, now: Long, i: Int? = null, ph: String? = null, steady: Boolean = false, tick: Boolean = false, best: Int? = null, newBest: Boolean = false, why: String? = null) {
        val sb = StringBuilder("""{"game":"copy","state":"$state","len":$len""")
        if (state == "turn" || state == "won" || state == "miss") sb.append(""","n":$n""")
        if (i != null) sb.append(""","i":$i""")
        if (state == "show" || state == "miss") sb.append(""","seq":[${seq.joinToString(",") { "\"${it.name.lowercase()}\"" }}]""")
        if (state == "turn") {
            readAs?.let { sb.append(""","read":"${it.name.lowercase()}"""") }
            if (cue) sb.append(""","down":true""")
            if (dimmed) sb.append(""","dim":true""")
            if (steady) sb.append(""","steady":true""")
            if (tick) sb.append(""","tick":true""")
        }
        if (state == "miss") {
            if (ph != null) sb.append(""","ph":"$ph"""")
            readAs?.let { sb.append(""","read":"${it.name.lowercase()}"""") }
            expected?.let { sb.append(""","exp":"${it.name.lowercase()}"""") }
            sb.append(""","left":${MAX_TRIES - tries}""")
        }
        if (state == "ready") sb.append(""","intro":$intro""")
        if (state == "over") sb.append(""","span":$span,"best":$best,"new":$newBest""")
        if (first) { first = false; sb.append(""","by":"$by"""") }
        if (why != null) sb.append(""","why":"$why"""")
        val json = sb.append(""","at":$now}""").toString()
        picture = if (state == "off") null else json
        emit(json)
        if (tick) sound("tick") else if (steady || state == "ready" || state == "won" || ph == "new") sound("chime")
    }

    companion object {
        const val START_LEN = 2
        const val MAX_TRIES = 2
        const val INTRO_MS = 2500L
        const val READY_MS = 1500L
        const val SHOW_MS = 800L
        const val GAP_MS = 300L
        const val WINDOW_MS = 600L
        const val LEAVE_MS = 300L
        const val TIMEOUT_MS = 8000L
        const val DIM_MS = 3000L
        const val WON_MS = 1500L
        const val MISS_MS = 1500L
        const val NEW_MS = 1500L
        const val OVER_MS = 10_000L
        const val CANCELLED_MS = 2500L
        const val HAND_GONE_MS = 20_000L
    }
}
