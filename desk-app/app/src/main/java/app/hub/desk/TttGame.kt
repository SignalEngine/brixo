package app.hub.desk

import kotlin.math.max
import kotlin.math.min
import kotlin.random.Random

// Noughts and crosses: the board, Jarvis's play, and the game. The board is 9 chars, 'X' (him), 'O' (Jarvis) or '.', square = row * 3 + col.
val TTT_LINES: List<List<Int>> = listOf(listOf(0, 1, 2), listOf(3, 4, 5), listOf(6, 7, 8), listOf(0, 3, 6), listOf(1, 4, 7), listOf(2, 5, 8), listOf(0, 4, 8), listOf(2, 4, 6))
fun tttLine(b: CharArray): List<Int>? = TTT_LINES.firstOrNull { b[it[0]] != '.' && b[it[0]] == b[it[1]] && b[it[1]] == b[it[2]] }
fun tttFull(b: CharArray) = b.none { it == '.' }
private fun other(who: Char) = if (who == 'O') 'X' else 'O'

// How good the board is for O with `turn` to move, by full search: 10 - depth when O wins, depth - 10 when X wins, 0 for a draw
// (so a quick win beats a slow one).
private fun tttScore(b: CharArray, turn: Char, depth: Int): Int {
    val line = tttLine(b)
    if (line != null) return if (b[line[0]] == 'O') 10 - depth else depth - 10
    if (tttFull(b)) return 0
    var best = if (turn == 'O') -100 else 100
    for (i in 0..8) if (b[i] == '.') {
        b[i] = turn
        val v = tttScore(b, other(turn), depth + 1)
        b[i] = '.'
        best = if (turn == 'O') max(best, v) else min(best, v)
    }
    return best
}

// Every best move for `who` on this board (it must have a free square). The board is left as it was.
fun tttBest(b: CharArray, who: Char): List<Int> {
    val scored = (0..8).filter { b[it] == '.' }.map { i -> b[i] = who; val v = tttScore(b, other(who), 1); b[i] = '.'; i to v }
    val top = if (who == 'O') scored.maxOf { it.second } else scored.minOf { it.second }
    return scored.filter { it.second == top }.map { it.first }
}

// Jarvis's move. A win that is there now is always taken. Otherwise `slip` of the time any free square (so he can be beaten: he can miss
// a block), and the rest of the time one of the best moves.
fun jarvisMove(b: CharArray, rand: Random, slip: Double): Int {
    val best = tttBest(b, 'O')
    best.firstOrNull { i -> b[i] = 'O'; val won = tttLine(b) != null; b[i] = '.'; won }?.let { return it }
    if (slip > 0.0 && rand.nextDouble() < slip) { val free = (0..8).filter { b[it] == '.' }; return free[rand.nextInt(free.size)] }
    return best[rand.nextInt(best.size)]
}

// One game: he is X and goes first. Pure Kotlin, driven by hand frames, taps and the clock: FaceWatch calls onFrame for every hand frame.
// Every change goes out through emit as one JSON picture of the whole game for the face page ('desk-game', logged by Hub). clip sends
// hand frames to Hub's log: the pointing hand of each mark ("ttt").
//
// The states:
//   IDLE       no game. Nothing starts one here: a pick in the game menu (GameMenu.kt) or a voice ask calls start.
//   TURN       his go. A pointing finger moves the cursor; DWELL_MS on one free square places his X (FRESH_MS for a cursor that has
//              just appeared). A tap places at once. No hand and no tap for 20 s, or no mark for 60 s: CANCELLED.
//   THINK      0.6 s. Jarvis's square is chosen when it begins and is in its picture (the face's eyes go to it); then his O lands.
//   RESULT     three in a row or a full board, 6 s, then IDLE.
//   CANCELLED  "Game stopped", 4 s, then IDLE.
// The 3 s with no new start after any end are the menu's (GameMenu.rest).
class TttGame(
    private val rand: Random = Random.Default,
    private val slip: Double = SLIP,
    private val clip: (List<HandFrame>, String) -> Unit = { _, _ -> },
    private val emit: (String) -> Unit,
) {
    private enum class S { IDLE, TURN, THINK, RESULT, CANCELLED }
    @Volatile private var s = S.IDLE
    private val board = CharArray(9) { '.' }
    private val cursor = Cursor()
    var by = ""; private set          // what started this game: "menu" or "voice"
    private var first = false         // the next event is the first of a game: it carries by
    private var moves = 0             // marks on the board
    private var reply = -1            // THINK: the square Jarvis will take
    private var fill = 0              // TURN: ms the ring on the cursor's square takes to fill; 0 = none (no cursor, or a taken square)
    private var dwellFrom = 0L        // TURN: since when the cursor has been on its square
    private var turnAt = 0L           // when his go began
    private var seenAt = 0L           // when a hand was last in a frame, he last tapped, or his go began
    private var until = 0L            // THINK, RESULT, CANCELLED: when it ends
    private var cancelWhy = ""
    private var pointer: HandFrame? = null     // the pointing hand last seen
    private val path = ArrayList<Int>()        // the squares the cursor has been on in this go
    private val trail = ArrayDeque<HandFrame>() // the pointing hand's frames in this go
    @Volatile private var picture: String? = null
    val on: Boolean get() = s != S.IDLE
    // The last picture sent while a game is on, for a face page that loaded late. null: no game.
    fun currentPicture(): String? = picture

    // "Jarvis, noughts and crosses". Ignored while a game is on.
    fun start(by: String, now: Long) { if (s == S.IDLE) begin(by, now) }
    fun stop(why: String, now: Long) { if (s != S.IDLE) off(why, now) }
    // A thumbs up on the result picture: a new game at once. false: not on the result picture.
    fun again(now: Long): Boolean { if (s != S.RESULT) return false; begin("again", now); return true }
    // The hand model could not start, so no frame will come: called in place of onFrame. It also ends the "Game stopped" picture.
    fun fail(now: Long) { if (s == S.CANCELLED) { if (now >= until) off(cancelWhy, now) } else if (s != S.IDLE) cancel("camera", now) }
    // He tapped a square on the face. Only on his go, only a free square.
    fun tap(cell: Int, now: Long) { if (s == S.TURN) { seenAt = now; place(cell, "tap", now) } }

    // hands: every hand on this frame (0 to 2). allowed: Jarvis is waiting and not muted.
    fun onFrame(hands: List<HandFrame>, now: Long, allowed: Boolean) {
        if (s == S.IDLE) return
        if (!allowed) return off("busy", now) // a talk, the alarm or a mute has the face
        if (hands.isNotEmpty()) seenAt = now
        when (s) {
            S.TURN -> turn(hands, now)
            S.THINK -> { track(hands, now); if (now >= until) jarvis(now) }
            S.RESULT -> if (now >= until) off("done", now)
            S.CANCELLED -> if (now >= until) off(cancelWhy, now)
            S.IDLE -> {}
        }
    }

    private fun begin(by: String, now: Long) {
        this.by = by; first = true; board.fill('.'); moves = 0; reply = -1; fill = 0
        cursor.reset(); pointer = null; path.clear(); trail.clear()
        s = S.TURN; turnAt = now; seenAt = now
        send("ready", now)
    }

    // The pointing hand (the one that pointed last, when two do) moves the cursor. true: the cursor's square changed.
    private fun track(hands: List<HandFrame>, now: Long): Boolean {
        val p = primaryHand(hands.filter(::isPointing), pointer?.takeIf { now - it.ms <= Cursor.GRACE_MS })
        if (p != null) { pointer = p; trail.addLast(p); if (trail.size > TRAIL_MAX) trail.removeFirst() }
        if (!cursor.onFrame(p, now)) return false
        if (cursor.cell >= 0) { path += cursor.cell; if (path.size > PATH_MAX) path.removeAt(0) }
        return true
    }

    private fun turn(hands: List<HandFrame>, now: Long) {
        val was = cursor.cell
        if (track(hands, now)) { // the cursor came, moved or went: the wait starts again
            val c = cursor.cell
            fill = if (c < 0 || board[c] != '.') 0 else if (was < 0) FRESH_MS else DWELL_MS
            dwellFrom = now
            send("turn", now)
        } else if (fill > 0 && pointer?.ms == now && now - dwellFrom >= fill) return place(cursor.cell, "point", now)
        if (now - seenAt >= HAND_GONE_MS) cancel("hand", now) else if (now - turnAt >= IDLE_MS) cancel("idle", now)
    }

    private fun place(cell: Int, via: String, now: Long) {
        if (s != S.TURN || cell !in 0..8 || board[cell] != '.') return
        board[cell] = 'X'; moves++
        if (via == "point" && trail.isNotEmpty()) clip(trail.toList(), "ttt")
        val line = tttLine(board)
        if (line != null || tttFull(board)) return finish(cell, via, now, line)
        reply = jarvisMove(board, rand, slip)
        s = S.THINK; until = now + THINK_MS
        send("think", now, cell = cell, via = via, next = reply)
    }

    private fun jarvis(now: Long) {
        board[reply] = 'O'; moves++
        val line = tttLine(board)
        if (line != null || tttFull(board)) return finish(reply, null, now, line)
        s = S.TURN; turnAt = now; seenAt = now; path.clear(); trail.clear()
        val c = cursor.cell
        if (c >= 0) path += c
        fill = if (c >= 0 && board[c] == '.') FRESH_MS else 0
        dwellFrom = now
        send("turn", now, cell = reply)
    }

    private fun finish(cell: Int, via: String?, now: Long, line: List<Int>?) {
        s = S.RESULT; until = now + RESULT_MS
        send("result", now, cell = cell, via = via, winner = if (line == null) "draw" else if (board[line[0]] == 'X') "james" else "jarvis", line = line)
    }

    private fun cancel(why: String, now: Long) { s = S.CANCELLED; cancelWhy = why; until = now + CANCELLED_MS; send("cancelled", now, why = why) }
    private fun off(why: String, now: Long) { send("off", now, why = why); s = S.IDLE; cursor.reset(); pointer = null }

    // Field order is fixed: game, state, board, cur, fill, n, cell, via, move, winner, line, by, why, tip, path, at.
    // cell: the square just marked (his at think and result, Jarvis's at turn and result). move: the square Jarvis will take.
    // tip, path: where the
    // cursor was (in squares, before rounding) and the squares it had been on, when a pointed mark landed.
    private fun send(state: String, now: Long, cell: Int? = null, via: String? = null, next: Int? = null, winner: String? = null, line: List<Int>? = null, why: String? = null) {
        val cur = if (state == "turn") cursor.cell else -1
        val sb = StringBuilder("""{"game":"ttt","state":"$state","board":"${board.concatToString()}","cur":$cur,"fill":${if (cur >= 0) fill else 0},"n":$moves""")
        if (cell != null) sb.append(""","cell":$cell""")
        if (via != null) sb.append(""","via":"$via"""")
        if (next != null) sb.append(""","move":$next""")
        if (winner != null) sb.append(""","winner":"$winner"""")
        if (line != null) sb.append(""","line":[${line.joinToString(",")}]""")
        if (first) { first = false; sb.append(""","by":"$by"""") }
        if (why != null) sb.append(""","why":"$why"""")
        if (via == "point") sb.append(""","tip":[${num(cursor.px, 2)},${num(cursor.py, 2)}],"path":[${path.joinToString(",")}]""")
        val json = sb.append(""","at":$now}""").toString()
        picture = if (state == "off") null else json
        emit(json)
    }
    private fun num(v: Float, places: Int) = String.format(java.util.Locale.ROOT, "%.${places}f", v)

    companion object {
        const val SLIP = 0.25
        const val THINK_MS = 600L
        const val DWELL_MS = 1000
        const val FRESH_MS = 1500
        const val RESULT_MS = 6000L
        const val CANCELLED_MS = 4000L
        const val HAND_GONE_MS = 20_000L
        const val IDLE_MS = 60_000L
        private const val PATH_MAX = 12
        private const val TRAIL_MAX = 40
    }
}
