package app.hub.desk

// Countdown: the numbers round of the TV show. Six number tiles and a target (101-999); he combines tiles with + - x / to make it before the
// clock runs out. One daily board (the same all day, once a day), then endless boards. The face page runs the board
// (hub/web/src/desk/countdown.ts: the deal, the solver, the clock, his steps). This class owns the game's life on the phone: start, which
// board (today's, or an endless seed), the 60 s with no touch, the result, his daily streak and best total, the next board, stop.
// Pure Kotlin, driven by the clock: FaceWatch calls onTick while it is on. Every change goes out through emit as one JSON picture.
//
// The states:
//   IDLE       no game. A pick in the game menu or a voice ask calls start (a new sitting: the total starts at 0).
//   PLAY       the page shows the rules or the board. tap and round (from the page; it also sends a tap every 5 s while its clock runs)
//              start the 60 s again (long enough to walk to the phone from the ready screen); IDLE_MS with neither: CANCELLED (why idle). over (from the page): OVER.
//   OVER       his result beside Jarvis's shortest way, 60 s (a touch starts the 60 s again), then IDLE. A thumbs up or the page's
//              button starts the next board in the same sitting.
//   CANCELLED  "Game stopped", 2.5 s, then IDLE.
class CountdownGame(
    private val get: (String) -> Int = { 0 },              // kept between games (FaceWatch: prefs "countdown"): dailyDay, dailyScore, streak, streakDay, best; 0 = not kept yet
    private val put: (String, Int) -> Unit = { _, _ -> },
    private val today: () -> Int = { 0 },                  // the London day as days since 1970-01-01
    private val seed: () -> Int = { 1 },                   // a new endless board
    private val sound: (String) -> Unit = {},              // "beep": a refused step. "chime": an exact hit
    private val emit: (String) -> Unit,
) {
    private enum class S { IDLE, PLAY, OVER, CANCELLED }
    @Volatile private var s = S.IDLE
    private var g = 0                                      // the game's number: the page's result must name it
    private var daily = false; private var day = 0; private var boardSeed = 0
    private var run = 0                                    // the points of this sitting
    private var by = ""; private var first = false
    private var tapAt = 0L; private var phaseAt = 0L; private var cancelWhy = ""
    @Volatile private var picture: String? = null
    val on: Boolean get() = s != S.IDLE
    val playing: Boolean get() = s == S.PLAY               // he is on the board: FaceWatch rests the hand model
    fun currentPicture(): String? = picture

    fun start(by: String, now: Long) { if (s == S.IDLE) { run = 0; begin(by, now) } }
    fun stop(why: String, now: Long) { if (s != S.IDLE) off(why, now) }
    fun again(now: Long): Boolean { if (s != S.OVER) return false; begin("again", now); return true }
    fun fail(now: Long) = onTick(now, true)                // no hand model: the game needs none, only the clock moves
    fun tap(now: Long) { if (s == S.PLAY) tapAt = now else if (s == S.OVER) phaseAt = now }
    // The page's gameTap(cell): 0 is any touch; 1 is the result's button (the same as a thumbs up). true: a new board started.
    fun touch(cell: Int, now: Long): Boolean { if (cell == 1 && again(now)) return true; tap(now); return false }
    fun round(ok: Boolean, now: Long) { if (s == S.PLAY) { tapAt = now; if (!ok) sound("beep") } }
    // off: the distance of his closest number from the target. steps: his steps up to it (0: no answer, then off must be 0). ms: on the board.
    // late: finished in overtime. It scores for the run; the daily score and streak count only what he made inside the 45 s.
    fun over(game: Int, off: Int, steps: Int, ms: Int, now: Long, late: Boolean = false) {
        if (s != S.PLAY || game != g || off !in 0..MAX_OFF || steps !in 0..MAX_STEPS || ms !in 0..MAX_MS || (steps == 0 && off != 0)) return
        val score = if (steps == 0) 0 else points(off)
        var streak = streakNow()
        if (daily) {
            val inTime = if (late) 0 else score
            streak = if (inTime == 10) (if (get("streakDay") == day - 1) get("streak") + 1 else 1) else 0
            put("streak", streak); if (inTime == 10) put("streakDay", day)
            put("dailyDay", day); put("dailyScore", inTime)
        }
        run += score
        val prev = get("best"); val newBest = run > prev
        if (newBest) put("best", run)
        s = S.OVER; phaseAt = now
        send("over", now, more = ""","daily":$daily,"day":$day,"seed":$boardSeed,"score":$score,"off":$off,"steps":$steps,"ms":$ms,"streak":$streak,"run":$run,"best":${if (newBest) run else prev},"new":$newBest${if (late) ""","late":true""" else ""}""")
        if (score == 10) sound("chime")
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
    // His streak as it stands on this game's day: broken when the last exact daily is older than yesterday.
    private fun streakNow(): Int { val d = get("streakDay"); return if (d == day || d == day - 1) get("streak") else 0 }
    private fun begin(by: String, now: Long) {
        this.by = by; first = true; g++; s = S.PLAY; tapAt = now
        day = today(); daily = get("dailyDay") != day; boardSeed = if (daily) 0 else seed().coerceAtLeast(1)
        send("play", now, more = ""","daily":$daily,"day":$day,"seed":$boardSeed,"done":${if (daily) -1 else get("dailyScore")},"streak":${streakNow()},"run":$run,"best":${get("best")}""")
    }
    private fun off(why: String, now: Long) { send("off", now, why = why); s = S.IDLE }

    // Field order is fixed: game, state, g, daily, day, seed, done, score, off, steps, ms, streak, run, best, new, by, why, at.
    private fun send(state: String, now: Long, more: String = "", why: String? = null) {
        val sb = StringBuilder("""{"game":"countdown","state":"$state","g":$g""").append(more)
        if (first) { first = false; sb.append(""","by":"$by"""") }
        if (why != null) sb.append(""","why":"$why"""")
        val json = sb.append(""","at":$now}""").toString()
        picture = if (state == "off") null else json
        emit(json)
    }
    companion object {
        const val IDLE_MS = 60_000L; const val OVER_MS = 60_000L; const val CANCELLED_MS = 2500L
        const val MAX_OFF = 99_999; const val MAX_STEPS = 5; const val MAX_MS = 1_800_000
        fun points(off: Int) = if (off == 0) 10 else if (off <= 5) 7 else if (off <= 10) 5 else 0 // TV scoring (countdown.ts cdPoints has the same table)
    }
}
