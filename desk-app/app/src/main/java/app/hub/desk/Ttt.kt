package app.hub.desk

import kotlin.math.abs
import kotlin.math.acos
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

// Noughts and crosses, the seeing part: which of two hands the old rules get, crossed forearms held still (the start), a pointing finger, and
// the cursor it moves. Pure Kotlin on the 21 hand points of Gesture.kt (image coords, y down); lengths are in hand sizes. Tested on the JVM (TttTest, TttRealClipsTest).
private const val T_WRIST = 0
private const val T_TIP = 8  // index fingertip
private const val T_MCP = 9  // middle knuckle
private const val SIZE_RATIO = 2f   // the two hands are about as far away as each other
private const val LEVEL = 1.5f      // and about as high as each other (knuckle to knuckle, hand sizes)
private const val DEG_MIN = 40f     // the angle between the two hands: parallel hands (clapping, praying, hands up) are under it,
private const val DEG_MAX = 130f    // folded arms (both hands sideways) are over it
private const val TILT_MAX = 35f    // the X stands upright, give or take
private const val BEHIND_MIN = 0.7f // the forearm lines cross this far behind each wrist: not at the wrists (chin on hands),
private const val BEHIND_MAX = 1.6f // and not an arm's length away (hands up in a V)
private fun gap(a: Pt, b: Pt) = hypot(a.x - b.x, a.y - b.y)

// The one hand the wave, the salute and rock paper scissors look at. One hand in view: that hand, as before two hands were looked for.
// Two: the hand nearest to prev (the hand they had on the last frame), so it never flips between his hands mid-wave; no prev: the bigger hand.
fun primaryHand(hands: List<HandFrame>, prev: HandFrame?): HandFrame? {
    val ok = hands.filter { it.pts.size >= 21 }
    if (ok.size <= 1) return ok.firstOrNull()
    if (prev != null && prev.pts.size >= 21) return ok.minByOrNull { gap(it.pts[T_WRIST], prev.pts[T_WRIST]) }
    return ok.maxByOrNull { handSize(it) }
}

// Two hands seen as crossed forearms. deg: the angle between the hands' directions; tilt: how far the X leans from upright;
// behindL, behindR: how far behind each wrist the two forearm lines cross, in hand sizes.
data class Cross(val deg: Float, val tilt: Float, val behindL: Float, val behindR: Float)

// The hand on the left of the picture first (by the middle knuckle).
private fun leftRight(a: HandFrame, b: HandFrame) = if (a.pts[T_MCP].x <= b.pts[T_MCP].x) a to b else b to a

// Crossed forearms, from geometry alone (no left/right labels, so a mirrored picture gives the same answer): each hand points along its
// forearm (wrist to middle knuckle); the hand on the left leans left and the hand on the right leans right; and the two lines, followed
// back from the wrists, cross a little way behind them. null: not an X.
fun crossOf(a: HandFrame, b: HandFrame): Cross? {
    if (a.pts.size < 21 || b.pts.size < 21) return null
    val sa = handSize(a); val sb = handSize(b)
    if (sa <= 0f || sb <= 0f || max(sa, sb) > SIZE_RATIO * min(sa, sb)) return null
    val hs = (sa + sb) / 2
    val (l, r) = leftRight(a, b)
    if (abs(l.pts[T_MCP].y - r.pts[T_MCP].y) > LEVEL * hs) return null
    val lw = l.pts[T_WRIST]; val rw = r.pts[T_WRIST]
    val lx = (l.pts[T_MCP].x - lw.x) / handSize(l); val ly = (l.pts[T_MCP].y - lw.y) / handSize(l)
    val rx = (r.pts[T_MCP].x - rw.x) / handSize(r); val ry = (r.pts[T_MCP].y - rw.y) / handSize(r)
    val deg = Math.toDegrees(acos((lx * rx + ly * ry).coerceIn(-1f, 1f)).toDouble()).toFloat()
    if (deg < DEG_MIN || deg > DEG_MAX) return null
    val turn = lx * ry - ly * rx // over 0: the left hand leans to the left of the right hand
    if (turn <= 0f) return null
    val bx = lx + rx; val by = ly + ry; val bn = hypot(bx, by)
    if (bn <= 0f) return null
    val tilt = Math.toDegrees(acos((-by / bn).coerceIn(-1f, 1f)).toDouble()).toFloat()
    if (tilt > TILT_MAX) return null
    val ex = lw.x - rw.x; val ey = lw.y - rw.y
    val behindL = (ex * ry - ey * rx) / turn / hs
    val behindR = (ly * ex - lx * ey) / turn / hs
    if (behindL < BEHIND_MIN || behindL > BEHIND_MAX || behindR < BEHIND_MIN || behindR > BEHIND_MAX) return null
    return Cross(deg, tilt, behindL, behindR)
}

// Crossed arms held still: the start of a game. The X must be seen for HOLD_MS, on at least MIN_FRAMES frames, with no more than MISSES
// frames in a row without it, no gap over GAP_MS between frames, and each hand's knuckle within STILL hand sizes of where it was when the hold began.
class CrossHold {
    private var from = -1L
    private var lastAt = -1L
    private var good = 0
    private var misses = 0
    private var l0: Pt? = null; private var r0: Pt? = null
    val left = ArrayDeque<HandFrame>(); val right = ArrayDeque<HandFrame>() // the frames of this hold, for Hub's log
    var last: Cross? = null; private set
    val holding: Boolean get() = from >= 0

    fun reset() { from = -1L; lastAt = -1L; good = 0; misses = 0; l0 = null; r0 = null; left.clear(); right.clear(); last = null }

    // true on every frame from the one that completes the hold: the caller reads left, right and last, then calls reset().
    fun onFrame(hands: List<HandFrame>, now: Long): Boolean {
        if (lastAt >= 0 && now - lastAt > GAP_MS) reset()
        lastAt = now
        val c = if (hands.size == 2) crossOf(hands[0], hands[1]) else null
        if (c == null) { if (from >= 0 && ++misses > MISSES) { reset(); lastAt = now }; return false }
        val (l, r) = leftRight(hands[0], hands[1])
        val hs = (handSize(l) + handSize(r)) / 2
        val lp = l.pts[T_MCP]; val rp = r.pts[T_MCP]
        val a = l0; val b = r0
        if (from < 0 || a == null || b == null || gap(lp, a) > STILL * hs || gap(rp, b) > STILL * hs) { reset(); lastAt = now; from = now; l0 = lp; r0 = rp }
        misses = 0; good++; last = c
        left.addLast(l); right.addLast(r)
        if (left.size > KEEP) { left.removeFirst(); right.removeFirst() }
        return now - from >= HOLD_MS && good >= MIN_FRAMES
    }

    companion object {
        const val HOLD_MS = 800L
        private const val MIN_FRAMES = 6
        private const val MISSES = 2
        private const val GAP_MS = 300L
        private const val STILL = 0.5f
        private const val KEEP = 40
    }
}

// Pointing: the index finger out and the other three not out (curled or half curled). The finger lines are Rps.kt's fingerStates.
fun isPointing(f: HandFrame): Boolean {
    if (f.pts.size < 21 || handSize(f) <= 0f) return false
    val s = fingerStates(f)
    return s[0] == 1 && s[1] != 1 && s[2] != 1 && s[3] != 1
}

// The cursor on the 3 x 3 board (square = row * 3 + col), moved by his index fingertip. Relative: a new cursor starts on the centre square
// (after a lost hand: on the square it left) and every STEP hand sizes the fingertip moves from there moves it one square. Across is
// mirrored: the camera's picture is not, so his move to his right is a move to the left in it. The fingertip is smoothed (SMOOTH), the
// cursor leaves a square only when it is HYST past the line to the next one, and at the board's edge it stops (EDGE) and comes straight back.
class Cursor {
    var cell = -1; private set // -1 = no cursor
    var px = 0f; private set   // its place in squares before rounding: 0..2 across, 0..2 down (for the log)
    var py = 0f; private set
    private var home = 4       // the square a new cursor starts on
    private var tx = 0f; private var ty = 0f // the smoothed fingertip
    private var unit = 1f      // one square in image units, fixed when the cursor appeared
    private var seenAt = -1L

    fun reset() { cell = -1; home = 4; seenAt = -1L }

    // f: the pointing hand on this frame, null = none. true: the cursor's square changed (it came, moved or went).
    fun onFrame(f: HandFrame?, now: Long): Boolean {
        val was = cell
        if (f == null) {
            if (cell >= 0 && now - seenAt > GRACE_MS) { home = cell; cell = -1 }
            return cell != was
        }
        val tip = f.pts[T_TIP]
        if (cell < 0) {
            unit = STEP * handSize(f); tx = tip.x; ty = tip.y
            cell = home; px = (home % 3).toFloat(); py = (home / 3).toFloat()
        } else {
            val nx = tx + SMOOTH * (tip.x - tx); val ny = ty + SMOOTH * (tip.y - ty)
            px = (px - (nx - tx) / unit).coerceIn(-EDGE, 2f + EDGE)
            py = (py + (ny - ty) / unit).coerceIn(-EDGE, 2f + EDGE)
            tx = nx; ty = ny
            cell = hop(cell / 3, py) * 3 + hop(cell % 3, px)
        }
        seenAt = now
        return cell != was
    }

    private fun hop(cur: Int, p: Float) = if (abs(p - cur) > 0.5f + HYST) p.roundToInt().coerceIn(0, 2) else cur

    companion object {
        const val STEP = 1.2f
        const val GRACE_MS = 400L
        private const val SMOOTH = 0.5f
        private const val HYST = 0.15f
        private const val EDGE = 0.25f
    }
}
