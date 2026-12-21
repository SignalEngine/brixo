package app.hub.desk

// Edge Spot: a fast-look touch game (useful field of view). A shape flashes in the middle of the screen and a star near its edge; he taps
// which shape, then where the star was; the flash gets shorter as he gets better; the score is his threshold in ms (lower is better).
// The face page runs the rounds (hub/web/src/desk/edge.ts: the flash is counted in screen frames there). This class owns the game's life
// on the phone: start, the 30 s with no tap, the result and his best, play again, stop. Pure Kotlin, driven by the clock: FaceWatch calls
// onTick on every camera frame while it is on. Every change goes out through emit as one JSON picture ('desk-game', logged by Hub).
// Levels (2026-11-24): three stages ("Level 1-3" on screen): the star alone, 3 fake stars, 7. One game is one stage. EdgeLevel says which stage comes next and where the flash starts.
//
// The states:
//   IDLE       no game. A pick in the game menu or a voice ask calls start.
//   PLAY       the page is playing. tap and round (from the page) start the 30 s again; IDLE_MS with neither: CANCELLED (why idle).
//              over (from the page): OVER.
//   OVER       his score and best, 10 s, then IDLE. A thumbs up (FaceWatch) starts again.
//   CANCELLED  "Game stopped", 2.5 s, then IDLE.
// The level rule. A game scored at or under UP_MS moves him up a stage for the next game; a game scored over DOWN_MS at stage 2 or 3 moves
// him down one. A game starts its flash at twice his last score at that stage, in ticks of 1/60 s (FROM_MIN at least, FROM_MAX at most;
// FROM_MAX = 500 ms when he has no score there yet), so a cold start sits above his threshold. UP_MS/DOWN_MS raised 100/200 -> 300/600 by the brain 2026-11-24: his real v1 games scored 735 and 259 ms and he asked for the fakes now.
object EdgeLevel {
    const val STAGES = 3; const val UP_MS = 300; const val DOWN_MS = 600; const val FROM_MIN = 2; const val FROM_MAX = 30
    fun next(stage: Int, ms: Int): Int = if (ms <= UP_MS && stage < STAGES) stage + 1 else if (ms > DOWN_MS && stage > 1) stage - 1 else stage
    fun from(lastMs: Int): Int = if (lastMs <= 0) FROM_MAX else kotlin.math.ceil(lastMs * 2 * 60 / 1000.0).toInt().coerceIn(FROM_MIN, FROM_MAX)
    fun bestKey(stage: Int) = if (stage == 1) "best" else "best$stage"
}

class EdgeGame(
    private val get: (String) -> Int = { 0 },                  // what is kept between games (FaceWatch: prefs "edge-spot"): stage, last1-3, best (stage 1), best2, best3; 0 = not kept yet
    private val put: (String, Int) -> Unit = { _, _ -> },
    private val sound: (String) -> Unit = {},                  // "chime": a round he got right
    private val emit: (String) -> Unit,
) {
    private enum class S { IDLE, PLAY, OVER, CANCELLED }
    @Volatile private var s = S.IDLE
    private var g = 0
    private var stage = 1                                      // this game's stage
    private var played = 0                                     // the stage of the last game begun since the app started (0: none)
    private var by = ""; private var first = false
    private var tapAt = 0L; private var phaseAt = 0L; private var cancelWhy = ""
    @Volatile private var picture: String? = null
    val on: Boolean get() = s != S.IDLE
    val playing: Boolean get() = s == S.PLAY
    fun currentPicture(): String? = picture

    fun start(by: String, now: Long) { if (s == S.IDLE) begin(by, now) }
    fun stop(why: String, now: Long) { if (s != S.IDLE) off(why, now) }
    fun again(now: Long): Boolean { if (s != S.OVER) return false; begin("again", now); return true }
    fun fail(now: Long) = onTick(now, true)
    fun tap(now: Long) { if (s == S.PLAY) tapAt = now }
    fun round(ok: Boolean, now: Long) { if (s == S.PLAY) { tapAt = now; if (ok) sound("chime") } }
    fun over(game: Int, ms: Int, fms: Double, rounds: Int, now: Long) {
        if (s != S.PLAY || game != g || ms !in 1..MAX_MS || !(fms > 0.0 && fms <= 1000.0) || rounds !in 1..20) return
        val key = EdgeLevel.bestKey(stage); val prev = get(key); val newBest = prev <= 0 || ms < prev; val nstage = EdgeLevel.next(stage, ms)
        s = S.OVER; phaseAt = now
        if (newBest) put(key, ms); put("last$stage", ms); put("stage", nstage)
        send("over", now, more = ""","stage":$stage,"ms":$ms,"best":${if (newBest) ms else prev},"new":$newBest,"nstage":$nstage,"fms":${String.format(java.util.Locale.ROOT, "%.2f", fms)},"rounds":$rounds""")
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
    // The stage of the next game. Nothing kept yet (the first game after the 2026-11-24 update): his v1 best counts as a stage 1 score.
    private fun stageNow(): Int { val k = get("stage"); if (k in 1..EdgeLevel.STAGES) return k; val b = get("best"); return if (b > 0) EdgeLevel.next(1, b) else 1 }
    private fun lastAt(stage: Int): Int { val l = get("last$stage"); return if (l > 0) l else if (stage == 1) get("best") else 0 }
    private fun begin(by: String, now: Long) {
        this.by = by; first = true; g++; s = S.PLAY; tapAt = now
        stage = stageNow(); val intro = stage != played; played = stage
        send("play", now, more = ""","stage":$stage,"from":${EdgeLevel.from(lastAt(stage))},"best":${get(EdgeLevel.bestKey(stage))}${if (intro) ""","intro":true""" else ""}""")
    }
    private fun off(why: String, now: Long) { send("off", now, why = why); s = S.IDLE }

    // Field order is fixed: game, state, g, stage, from, ms, best, new, nstage, fms, rounds, intro, by, why, at.
    private fun send(state: String, now: Long, more: String = "", why: String? = null) {
        val sb = StringBuilder("""{"game":"edge","state":"$state","g":$g""").append(more)
        if (first) { first = false; sb.append(""","by":"$by"""") }
        if (why != null) sb.append(""","why":"$why"""")
        val json = sb.append(""","at":$now}""").toString()
        picture = if (state == "off") null else json
        emit(json)
    }
    companion object { const val IDLE_MS = 30_000L; const val OVER_MS = 10_000L; const val CANCELLED_MS = 2500L; const val MAX_MS = 60_000 }
}
