package app.hub.desk

// Join the Dots: a pen trail game (Trail Making Test part B). 25 circles, 1-13 and A-L; he draws one line 1-A-2-B-3-C... as fast as he can.
// A wrong circle is an error: the line goes back to the last right circle and the clock keeps running. The score is his time and his error
// count; his best is the lowest time of a finished trail. The face page runs the trail (hub/web/src/desk/dots.ts: the layout, the line, the
// clock, the 300 s stop). This class owns the game's life on the phone: start, the 30 s with no touch, the result and his best, play again,
// stop. Pure Kotlin, driven by the clock: FaceWatch calls onTick on every camera frame while it is on. Every change goes out through emit
// as one JSON picture ('desk-game', logged by Hub).
//
// The states:
//   IDLE       no game. A pick in the game menu or a voice ask calls start.
//   PLAY       the page is playing. tap and round (from the page) start the 30 s again; IDLE_MS with neither: CANCELLED (why idle).
//              over (from the page): OVER.
//   OVER       his time, errors and best, 10 s, then IDLE. A thumbs up (FaceWatch) starts again.
//   CANCELLED  "Game stopped", 2.5 s, then IDLE.
class DotsGame(
    private val best: () -> Int = { 0 },        // his best time so far in ms (0: none yet)
    private val onOver: (Int) -> Unit = {},     // the time of a finished trail in ms (saved by the caller)
    private val sound: (String) -> Unit = {},   // "beep": a wrong circle. "chime": the trail is finished
    private val emit: (String) -> Unit,
) {
    private enum class S { IDLE, PLAY, OVER, CANCELLED }
    @Volatile private var s = S.IDLE
    private var g = 0                                  // the game's number: the page's result must name it
    private var by = ""; private var first = false
    private var tapAt = 0L; private var phaseAt = 0L; private var cancelWhy = ""
    @Volatile private var picture: String? = null
    val on: Boolean get() = s != S.IDLE
    val playing: Boolean get() = s == S.PLAY          // he is drawing: FaceWatch rests the hand model
    fun currentPicture(): String? = picture

    fun start(by: String, now: Long) { if (s == S.IDLE) begin(by, now) }
    fun stop(why: String, now: Long) { if (s != S.IDLE) off(why, now) }
    fun again(now: Long): Boolean { if (s != S.OVER) return false; begin("again", now); return true }
    fun fail(now: Long) = onTick(now, true)           // no hand model: the game needs none, only the clock moves
    fun tap(now: Long) { if (s == S.PLAY) tapAt = now }
    // The page's gameTap(cell): 0 is any touch while he draws; 1 is the result's "Again" button (the same as a thumbs up). true: a new game started.
    fun touch(cell: Int, now: Long): Boolean { if (cell == 1 && again(now)) return true; tap(now); return false }
    fun round(ok: Boolean, now: Long) { if (s == S.PLAY) { tapAt = now; if (!ok) sound("beep") } }
    // n: circles joined. A finished trail has n == N. A trail the page stopped at 300 s has fewer and ms == MAX_MS: shown, never a best.
    fun over(game: Int, ms: Int, errors: Int, n: Int, now: Long) {
        if (s != S.PLAY || game != g || ms !in 1..MAX_MS || errors !in 0..MAX_ERRORS || n !in 1..N || (n < N && ms != MAX_MS)) return
        val prev = best(); val done = n == N; val newBest = done && (prev <= 0 || ms < prev)
        s = S.OVER; phaseAt = now
        send("over", now, more = ""","ms":$ms,"errors":$errors,"n":$n,"best":${if (newBest) ms else prev},"new":$newBest""")
        if (done) { onOver(ms); sound("chime") }
    }
    fun onTick(now: Long, allowed: Boolean) {
        if (s == S.IDLE) return
        if (!allowed) return off("busy", now)
        when (s) {
            S.PLAY -> if (now - tapAt >= IDLE_MS) { s = S.CANCELLED; cancelWhy = "idle"; phaseAt = now; send("cancelled", now, why = "idle") }
            S.OVER -> if (now - phaseAt >= OVER_MS) off("done", now)
            S.CANCELLED -> if (now >= phaseAt + CANCELLED_MS) off(cancelWhy, now)
            S.IDLE -> {}
        }
    }
    private fun begin(by: String, now: Long) { this.by = by; first = true; g++; s = S.PLAY; tapAt = now; send("play", now, more = ""","best":${best()}""") }
    private fun off(why: String, now: Long) { send("off", now, why = why); s = S.IDLE }

    // Field order is fixed: game, state, g, ms, errors, n, best, new, by, why, at.
    private fun send(state: String, now: Long, more: String = "", why: String? = null) {
        val sb = StringBuilder("""{"game":"dots","state":"$state","g":$g""").append(more)
        if (first) { first = false; sb.append(""","by":"$by"""") }
        if (why != null) sb.append(""","why":"$why"""")
        val json = sb.append(""","at":$now}""").toString()
        picture = if (state == "off") null else json
        emit(json)
    }
    companion object { const val IDLE_MS = 30_000L; const val OVER_MS = 10_000L; const val CANCELLED_MS = 2500L; const val MAX_MS = 300_000; const val MAX_ERRORS = 999; const val N = 25 }
}
