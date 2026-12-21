package app.hub.desk

import kotlin.math.max
import kotlin.random.Random

// The focus break: 5 minutes of connect 4 against Jarvis, then "Back to work". He is X and goes first in every game. Pure Kotlin, driven
// by hand frames, taps and the clock: FaceWatch calls onFrame for every hand frame. Every change goes out through emit as one JSON picture
// of the whole game for the face page ('desk-game' with game "c4", logged by Hub). clip sends hand frames to Hub's log: the pointing hand
// of each disc ("c4").
// mover picks Jarvis's column (c4Move; the tests script it).
//
// The states:
//   IDLE       no break. Nothing starts one here: a pick in the game menu (GameMenu.kt) or a voice ask calls start.
//   TURN       his go. A pointing finger moves the column cursor; DWELL_MS over a column with room drops his disc (FRESH_MS for a cursor
//              that has just appeared). A tap drops at once. No hand and no tap for 20 s, or no disc for 60 s: CANCELLED; 5 s before
//              either the turn picture goes out again with warn ("Still there?"). For READY_MS after the ready picture no turn picture
//              goes out (the ready picture stays): the cursor still moves, and a disc dropped by dwell or tap ends that hold early.
//   THINK      0.6 s. Jarvis's column is chosen when it begins and is in its picture (the face's eyes go to it); then his disc drops.
//   RESULT     four in a row or a full board. Nothing restarts for RESTART_MS: the result picture carries lock 3 and goes out again each
//              second with lock 2, 1, 0 ("Play again in N"). Then a pointing hand held AGAIN_MS, or a tap, starts the next game (the
//              clock keeps running). Left alone for RESULT_MS: OVER.
//   OVER       "Back to work", 4 s, then IDLE. The 5 minutes are up (from TURN, THINK or RESULT, whatever is going on), or a result was left alone.
//   CANCELLED  "Game stopped", 4 s, then IDLE.
// The 3 s with no new start after any end are the menu's (GameMenu.rest).
class FocusGame(
    private val rand: Random = Random.Default,
    private val slip: Double = SLIP,
    private val clip: (List<HandFrame>, String) -> Unit = { _, _ -> },
    private val mover: (CharArray) -> C4Pick = { b -> c4Move(b, rand, slip) },
    private val emit: (String) -> Unit,
) {
    private enum class S { IDLE, TURN, THINK, RESULT, OVER, CANCELLED }
    @Volatile private var s = S.IDLE
    private val board = CharArray(C4_COLS * C4_ROWS) { '.' }
    private val cursor = ColCursor()
    var by = ""; private set          // what started this break: "menu" or "voice"
    private var first = false         // the next event is the first of a break: it carries by
    private var moves = 0             // discs on the board
    private var games = 0             // the game of this break now on the board: 1, 2, ...
    private var endAt = 0L            // when the break's 5 minutes are up
    private var reply: C4Pick? = null // THINK: the column Jarvis will play
    private var fill = 0              // TURN: ms the ring over the cursor's column takes to fill; 0 = none (no cursor, or a full column)
    private var dwellFrom = 0L        // TURN: since when the cursor has been over its column
    private var turnAt = 0L           // when his go began
    private var seenAt = 0L           // when a hand was last in a frame, he last tapped, or his go began
    private var until = 0L            // THINK: when Jarvis's disc drops. RESULT: when a result left alone ends the break. OVER, CANCELLED: when it ends
    private var lockUntil = 0L        // RESULT: no next game before this
    private var againFrom = -1L       // RESULT: since when he has been pointing, after the lock
    private var endWhy = ""           // OVER, CANCELLED: the why of the off that follows
    private var holdUntil = 0L        // TURN: no turn picture before this (the ready picture stays); 0 = no hold
    private var warned = false        // TURN: the last turn picture said "Still there?"
    private var resultAt = 0L         // RESULT: when it began
    private var lockSent = 0          // RESULT: the lock seconds in the last result picture
    private var resCol = 0; private var resWinner = ""; private var resLine: List<Int>? = null // RESULT: the picture, to send again
    private var pointer: HandFrame? = null      // the pointing hand last seen
    private val path = ArrayList<Int>()         // the columns the cursor has been over in this go
    private val trail = ArrayDeque<HandFrame>() // the pointing hand's frames in this go
    @Volatile private var picture: String? = null
    val on: Boolean get() = s != S.IDLE
    // The last picture sent while a break is on, for a face page that loaded late. null: no break.
    fun currentPicture(): String? = picture

    // "Jarvis, focus game". Ignored while a break is on.
    fun start(by: String, now: Long) { if (s == S.IDLE) begin(by, now) }
    fun stop(why: String, now: Long) { if (s != S.IDLE) off(why, now) }
    // A thumbs up on the result picture, after the lock: the next game of this break (the 5 minutes keep running). false: not now.
    fun again(now: Long): Boolean { if (s != S.RESULT || now < lockUntil) return false; newGame(now); return true }
    // The hand model could not start, so no frame will come: called in place of onFrame. It also ends the "Game stopped" and "Back to work" pictures.
    fun fail(now: Long) { if (s == S.CANCELLED || s == S.OVER) { if (now >= until) off(endWhy, now) } else if (s != S.IDLE) cancel("camera", now) }
    // He tapped a column on the face. On his go: a disc, when the column has room. On a result, after the lock: the next game.
    fun tap(col: Int, now: Long) {
        if (now >= endAt && (s == S.TURN || s == S.RESULT)) return over("time", now) // a tap after 5:00 is the hard stop, not a disc (review P2)
        if (s == S.TURN) { seenAt = now; place(col, "tap", now) }
        else if (s == S.RESULT && now >= lockUntil && col in 0 until C4_COLS) newGame(now)
    }

    // hands: every hand on this frame (0 to 2). allowed: Jarvis is waiting and not muted.
    fun onFrame(hands: List<HandFrame>, now: Long, allowed: Boolean) {
        if (s == S.IDLE) return
        if (!allowed) return off("busy", now) // a talk, the alarm or a mute has the face
        if (hands.isNotEmpty()) seenAt = now
        if (now >= endAt && (s == S.TURN || s == S.THINK || s == S.RESULT)) return over("time", now) // the hard stop
        when (s) {
            S.TURN -> turn(hands, now)
            S.THINK -> { track(hands, now); if (now >= until) jarvis(now) }
            S.RESULT -> result(hands, now)
            S.OVER, S.CANCELLED -> if (now >= until) off(endWhy, now)
            S.IDLE -> {}
        }
    }

    private fun begin(by: String, now: Long) { this.by = by; first = true; games = 0; endAt = now + BREAK_MS; newGame(now) }


    private fun newGame(now: Long) {
        board.fill('.'); moves = 0; games++; reply = null; fill = 0; againFrom = -1L
        cursor.reset(); pointer = null; path.clear(); trail.clear()
        s = S.TURN; turnAt = now; seenAt = now; warned = false; holdUntil = now + READY_MS
        send("ready", now)
    }

    // The pointing hand on this frame (the one that pointed last, when two do), or null.
    private fun pointing(hands: List<HandFrame>, now: Long): HandFrame? {
        val p = primaryHand(hands.filter(::isPointing), pointer?.takeIf { now - it.ms <= ColCursor.GRACE_MS })
        if (p != null) pointer = p
        return p
    }

    // The pointing hand moves the cursor. true: the cursor's column changed.
    private fun track(hands: List<HandFrame>, now: Long): Boolean {
        val p = pointing(hands, now)
        if (p != null) { trail.addLast(p); if (trail.size > TRAIL_MAX) trail.removeFirst() }
        if (!cursor.onFrame(p, now)) return false
        if (cursor.col >= 0) { path += cursor.col; if (path.size > PATH_MAX) path.removeAt(0) }
        return true
    }

    private fun room(col: Int) = col in 0 until C4_COLS && c4Row(board, col) >= 0

    private fun turn(hands: List<HandFrame>, now: Long) {
        val was = cursor.col
        val moved = track(hands, now)
        if (moved) { // the cursor came, moved or went: the wait starts again
            val c = cursor.col
            fill = if (c < 0 || !room(c)) 0 else if (was < 0) FRESH_MS else DWELL_MS
            dwellFrom = now
        } else if (fill > 0 && pointer?.ms == now && now - dwellFrom >= fill) return place(cursor.col, "point", now)
        val warn = now - seenAt >= HAND_GONE_MS - WARN_MS || now - turnAt >= IDLE_MS - WARN_MS // 5 s before either stop: "Still there?"
        val turned = warn != warned; warned = warn
        val release = holdUntil != 0L && now >= holdUntil // the ready picture has had its 2 s: his go shows, as it now is
        if (release) holdUntil = 0L
        if (release || (holdUntil == 0L && (moved || turned))) send("turn", now)
        if (now - seenAt >= HAND_GONE_MS) cancel("hand", now) else if (now - turnAt >= IDLE_MS) cancel("idle", now)
    }

    private fun place(col: Int, via: String, now: Long) {
        if (s != S.TURN || !room(col)) return
        holdUntil = 0L
        val cell = c4Drop(board, col, 'X'); moves++
        if (via == "point" && trail.isNotEmpty()) clip(trail.toList(), "c4")
        val line = c4LineAt(board, cell)
        if (line != null || c4Full(board)) return finish(col, via, now, line)
        val pick = mover(board); reply = pick
        s = S.THINK; until = now + THINK_MS
        send("think", now, col = col, via = via, pick = pick)
    }

    private fun jarvis(now: Long) {
        val pick = reply ?: return off("done", now)
        val cell = c4Drop(board, pick.col, 'O'); moves++
        val line = c4LineAt(board, cell)
        if (line != null || c4Full(board)) return finish(pick.col, null, now, line)
        s = S.TURN; turnAt = now; seenAt = now; warned = false; path.clear(); trail.clear()
        val c = cursor.col
        if (c >= 0) path += c
        fill = if (c >= 0 && room(c)) FRESH_MS else 0
        dwellFrom = now
        send("turn", now, col = pick.col)
    }

    private fun finish(col: Int, via: String?, now: Long, line: List<Int>?) {
        s = S.RESULT; until = now + RESULT_MS; lockUntil = now + RESTART_MS; againFrom = -1L
        resultAt = now; lockSent = LOCK_S; resCol = col; resLine = line; resWinner = if (line == null) "draw" else if (board[line[0]] == 'X') "james" else "jarvis"
        send("result", now, col = col, via = via, winner = resWinner, line = line, lock = LOCK_S)
    }

    // RESULT: after the lock a pointing hand held AGAIN_MS starts the next game. A result left alone ends the break.
    private fun result(hands: List<HandFrame>, now: Long) {
        val lock = max(0, LOCK_S - ((now - resultAt) / 1000).toInt())
        if (lock < lockSent) { lockSent = lock; send("result", now, col = resCol, winner = resWinner, line = resLine, lock = lock) } // the lock counts down: once a second, with no via (his disc is logged once)
        val p = pointing(hands, now)
        if (now >= lockUntil) {
            val seen = pointer
            if (p != null) { if (againFrom < 0) againFrom = now }
            else if (seen == null || now - seen.ms > ColCursor.GRACE_MS) againFrom = -1L
            if (p != null && againFrom >= 0 && now - againFrom >= AGAIN_MS) return newGame(now)
        }
        if (now >= until) over("done", now)
    }

    private fun over(why: String, now: Long) { s = S.OVER; endWhy = why; until = now + OVER_MS; send("over", now, why = why) }
    private fun cancel(why: String, now: Long) { s = S.CANCELLED; endWhy = why; until = now + CANCELLED_MS; send("cancelled", now, why = why) }
    private fun off(why: String, now: Long) { send("off", now, why = why); s = S.IDLE; cursor.reset(); pointer = null }

    // Field order is fixed: game, state, board, cur, fill, n, g, left, col, via, move, how, score, winner, line, lock, warn, by, why, tip, path, at.
    // fill: the ms the ring still needs (a turn picture sent again while he waits over a column carries what is left). lock: the seconds
    // before a next game may start (3, 2, 1, 0). warn: true in a turn picture 5 s before a stop.
    // g: the game of this break (1, 2, ...). left: ms of the break left (0 in the over picture). col: the column just played (his at think
    // and result, Jarvis's at turn and result). move, how, score: the column Jarvis will play, why, and the search's value. tip, path: where the cursor was
    // (in columns, before rounding) and the columns it had been over, when a pointed disc dropped.
    private fun send(state: String, now: Long, col: Int? = null, via: String? = null, pick: C4Pick? = null, winner: String? = null, line: List<Int>? = null, why: String? = null, lock: Int? = null) {
        val cur = if (state == "turn") cursor.col else -1
        val left = if (state == "over") 0L else max(0L, endAt - now)
        val sb = StringBuilder("""{"game":"c4","state":"$state","board":"${board.concatToString()}","cur":$cur,"fill":${if (cur >= 0 && fill > 0) max(1L, fill - (now - dwellFrom)) else 0},"n":$moves,"g":$games,"left":$left""")
        if (col != null) sb.append(""","col":$col""")
        if (via != null) sb.append(""","via":"$via"""")
        if (pick != null) sb.append(""","move":${pick.col},"how":"${pick.how}","score":${pick.score}""")
        if (winner != null) sb.append(""","winner":"$winner"""")
        if (line != null) sb.append(""","line":[${line.joinToString(",")}]""")
        if (lock != null) sb.append(""","lock":$lock""")
        if (state == "turn" && warned) sb.append(""","warn":true""")
        if (first) { first = false; sb.append(""","by":"$by"""") }
        if (why != null) sb.append(""","why":"$why"""")
        if (via == "point") sb.append(""","tip":${num(cursor.px, 2)},"path":[${path.joinToString(",")}]""")
        val json = sb.append(""","at":$now}""").toString()
        picture = if (state == "off") null else json
        emit(json)
    }
    private fun num(v: Float, places: Int) = String.format(java.util.Locale.ROOT, "%.${places}f", v)

    companion object {
        const val SLIP = 0.20
        const val BREAK_MS = 300_000L
        const val THINK_MS = 600L
        const val DWELL_MS = 1000
        const val FRESH_MS = 1500
        const val RESTART_MS = 3000L
        const val AGAIN_MS = 1000L
        const val RESULT_MS = 30_000L
        const val OVER_MS = 4000L
        const val CANCELLED_MS = 4000L
        const val HAND_GONE_MS = 20_000L
        const val IDLE_MS = 60_000L
        const val READY_MS = 2000L
        const val WARN_MS = 5000L
        private const val LOCK_S = 3 // RESTART_MS in seconds
        private const val PATH_MAX = 12
        private const val TRAIL_MAX = 40
    }
}
