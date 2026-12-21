package app.hub.desk

import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

// The seeing part of the game menu and the focus break: two fists together held still (the start of every game), the old fists-and-thumbs start (ThumbHold: wired to nothing since the game menu, 2026-11-17; kept until the menu passes its live gates), and the tile cursor his pointing finger moves. Pure Kotlin on the 21 hand points of Gesture.kt (image coords, y down); lengths are in hand sizes. Tested on the JVM (FocusTest, GameMenuTest, MenuRealClipsTest).
private const val F_THUMB_TIP = 4
private const val F_INDEX_TIP = 8
private const val F_INDEX_MCP = 5
private const val F_PINKY_MCP = 17
private val F_KNUCKLES = listOf(5, 9, 13, 17) // index, middle, ring, pinky knuckles
private const val F_PALM_K = 1.3f     // a fist seen knuckles-first is short from wrist to knuckle: its width (index to pinky knuckle) times this stands in
private const val F_SIZE_RATIO = 2f   // the two fists are about as far away as each other
private const val F_GAP_MIN = 0.4f    // knuckles to knuckles: two real fists are not closer,
const val MENU_GAP_MIN = 0.7f         // the menu start asks more (his real start is 0.74-1.21; two clips of one hand laid over each other can be closer)
private const val F_GAP_MAX = 1.5f    // and fists that are together are not farther apart
private const val F_LEVEL_MAX = 0.8f  // side by side, not one on top of the other
private fun fGap(a: Pt, b: Pt) = hypot(a.x - b.x, a.y - b.y)

// A fist's size: the hand size, or its palm width when the fist points at the camera.
fun fistSize(f: HandFrame) = max(handSize(f), F_PALM_K * fGap(f.pts[F_INDEX_MCP], f.pts[F_PINKY_MCP]))
// The middle of the four knuckles.
fun knuckles(f: HandFrame) = Pt(F_KNUCKLES.map { f.pts[it].x }.average().toFloat(), F_KNUCKLES.map { f.pts[it].y }.average().toFloat())
// Where the thumb tip is from the knuckles, in hand sizes (picture axes: the fists are held still).
fun thumbAt(f: HandFrame): Pt { val k = knuckles(f); val s = fistSize(f); return Pt((f.pts[F_THUMB_TIP].x - k.x) / s, (f.pts[F_THUMB_TIP].y - k.y) / s) }

// Two fists together on one frame. l: the fist on the left of the picture. gap: knuckles to knuckles; level: how far apart in height (hand sizes).
data class FistPair(val l: HandFrame, val r: HandFrame, val hs: Float, val gap: Float, val level: Float)

// Two fists (Rps.kt's isFist: at most one finger out), about the same size, side by side with their knuckles together. null: not a pair.
fun fistPairOf(a: HandFrame, b: HandFrame, gapMin: Float = F_GAP_MIN): FistPair? {
    if (!isFist(a) || !isFist(b)) return null
    val sa = fistSize(a); val sb = fistSize(b)
    if (max(sa, sb) > F_SIZE_RATIO * min(sa, sb)) return null
    val hs = (sa + sb) / 2
    val ka = knuckles(a); val kb = knuckles(b)
    val gap = fGap(ka, kb) / hs; val level = abs(ka.y - kb.y) / hs
    if (gap < gapMin || gap > F_GAP_MAX || level > F_LEVEL_MAX) return null
    return if (ka.x <= kb.x) FistPair(a, b, hs, gap, level) else FistPair(b, a, hs, gap, level)
}

// One thumb's wiggle. p is thumbAt of each frame. A turn: the tip came back SWING from the far end of a stroke that was itself at least
// SWING long. turns and reach (how far from the knuckles the tip got) cover the last WINDOW_MS only, so slow jitter never adds up.
class Wiggle {
    private var ref: Pt? = null // where the stroke now running began
    private var ext: Pt? = null // its far end so far
    private val turnsAt = ArrayDeque<Long>()
    private val outs = ArrayDeque<Pair<Long, Float>>()
    val turns: Int get() = turnsAt.size
    val reach: Float get() = outs.maxOfOrNull { it.second } ?: 0f

    fun reset() { ref = null; ext = null; turnsAt.clear(); outs.clear() }

    fun onFrame(p: Pt, now: Long) {
        outs.addLast(now to hypot(p.x, p.y))
        val r = ref; val e = ext
        if (r == null || e == null) { ref = p; ext = p }
        else if (fGap(p, r) > fGap(e, r)) ext = p
        else if (fGap(e, r) >= SWING && fGap(p, e) >= SWING) { turnsAt.addLast(now); ref = e; ext = p }
        while (turnsAt.isNotEmpty() && now - turnsAt.first() > WINDOW_MS) turnsAt.removeFirst()
        while (outs.isNotEmpty() && now - outs.first().first > WINDOW_MS) outs.removeFirst()
    }

    companion object {
        const val SWING = 0.15f
        const val WINDOW_MS = 1200L
    }
}

// Two fists together with both thumbs wiggling: the start of the focus break. The pair must be seen for HOLD_MS, on at least MIN_FRAMES
// frames, never away for over LOST_MS, no gap over GAP_MS between frames, each fist's knuckles within STILL hand sizes of where the hold
// began; and each thumb must have turned TURNS times and reached THUMB_OUT hand sizes from its knuckles inside the wiggle window.
class ThumbHold {
    private var from = -1L
    private var lastAt = -1L // the last frame of any kind
    private var pairAt = -1L // the last frame with the pair
    private var good = 0
    private var l0: Pt? = null; private var r0: Pt? = null
    private val wl = Wiggle(); private val wr = Wiggle()
    val left = ArrayDeque<HandFrame>(); val right = ArrayDeque<HandFrame>() // the frames of this hold, for Hub's log
    var last: FistPair? = null; private set
    val holding: Boolean get() = from >= 0
    val wiggling: Boolean get() = from >= 0 && wl.turns >= 1 && wr.turns >= 1 // both thumbs have moved
    val heldMs: Long get() = if (from < 0) 0L else pairAt - from
    // A pair seen just now in a young hold: FaceWatch looks at every camera frame while this is true, so a fast wiggle is not missed.
    fun fresh(now: Long) = from >= 0 && now - pairAt <= LOST_MS && pairAt - from <= FAST_MS
    // What was seen: gap, level, the left thumb's reach, the right's, the left thumb's turns, the right's.
    fun numbers(): List<Float> = listOf(last?.gap ?: 0f, last?.level ?: 0f, wl.reach, wr.reach, wl.turns.toFloat(), wr.turns.toFloat())

    fun reset() { from = -1L; lastAt = -1L; pairAt = -1L; good = 0; l0 = null; r0 = null; wl.reset(); wr.reset(); left.clear(); right.clear(); last = null }

    // true on the frame that completes the hold: the caller reads left, right and numbers(), then calls reset().
    fun onFrame(hands: List<HandFrame>, now: Long): Boolean {
        if (lastAt >= 0 && now - lastAt > GAP_MS) reset()
        lastAt = now
        val p = if (hands.size == 2) fistPairOf(hands[0], hands[1]) else null
        if (p == null) { if (from >= 0 && now - pairAt > LOST_MS) { reset(); lastAt = now }; return false }
        val kl = knuckles(p.l); val kr = knuckles(p.r)
        val a = l0; val b = r0
        if (from < 0 || a == null || b == null || fGap(kl, a) > STILL * p.hs || fGap(kr, b) > STILL * p.hs) { reset(); lastAt = now; from = now; l0 = kl; r0 = kr }
        pairAt = now; good++; last = p
        wl.onFrame(thumbAt(p.l), now); wr.onFrame(thumbAt(p.r), now)
        left.addLast(p.l); right.addLast(p.r)
        if (left.size > KEEP) { left.removeFirst(); right.removeFirst() }
        return now - from >= HOLD_MS && good >= MIN_FRAMES && wl.turns >= TURNS && wr.turns >= TURNS && wl.reach >= THUMB_OUT && wr.reach >= THUMB_OUT
    }

    companion object {
        const val HOLD_MS = 800L
        const val TURNS = 3
        const val THUMB_OUT = 0.5f
        const val FAST_MS = 2500L
        private const val MIN_FRAMES = 6
        private const val LOST_MS = 300L
        private const val GAP_MS = 300L
        private const val STILL = 0.4f
        private const val KEEP = 40
    }
}

// A cursor over a row of tiles (the 7 columns of the connect 4 board, the 3 tiles of the game menu), moved by his index fingertip
// (Ttt.kt's isPointing). Relative: a new cursor starts on the middle tile (after a lost hand: on the tile it left) and every STEP hand sizes
// the fingertip moves along the cursor's axis moves it one tile. down = false: the axis is across, mirrored (the camera's picture is not
// mirrored, so his move to his right is a move to the left in it); up and down does nothing. down = true (tiles stacked): the axis is
// down the picture, not mirrored; sideways does nothing. The fingertip is smoothed (SMOOTH), the cursor leaves a tile only when it is HYST
// past the line to the next one, and at the edge it stops (EDGE) and comes straight back.
class ColCursor(cols: Int = 7, private val down: Boolean = false, start: Int = cols / 2) {
    var col = -1; private set // -1 = no cursor
    var px = 0f; private set  // its place in tiles before rounding, 0..last (for the log)
    private val mid = start
    private val last = cols - 1
    private var home = mid    // the tile a new cursor starts on
    private var t = 0f        // the smoothed fingertip, along the axis
    private var unit = 1f     // one tile in image units, fixed when the cursor appeared
    private var seenAt = -1L

    fun reset() { col = -1; home = mid; seenAt = -1L }

    // f: the pointing hand on this frame, null = none. true: the cursor's tile changed (it came, moved or went).
    fun onFrame(f: HandFrame?, now: Long): Boolean {
        val was = col
        if (f == null) {
            if (col >= 0 && now - seenAt > GRACE_MS) { home = col; col = -1 }
            return col != was
        }
        val v = if (down) f.pts[F_INDEX_TIP].y else f.pts[F_INDEX_TIP].x
        if (col < 0) { unit = STEP * handSize(f); t = v; col = home; px = home.toFloat() }
        else {
            val n = t + SMOOTH * (v - t)
            px = (px + (if (down) n - t else t - n) / unit).coerceIn(-EDGE, last + EDGE)
            t = n
            if (abs(px - col) > 0.5f + HYST) col = px.roundToInt().coerceIn(0, last)
        }
        seenAt = now
        return col != was
    }

    companion object {
        const val STEP = 0.9f
        const val GRACE_MS = 400L
        private const val SMOOTH = 0.5f
        private const val HYST = 0.15f
        private const val EDGE = 0.25f
    }
}

private const val F_BELOW_BROW = 2.0f // in front of his chest: the knuckles' middle is at least this many fist sizes under his brow
internal fun f2(v: Float) = String.format(java.util.Locale.ROOT, "%.2f", v)

// Where a fist pair is. y: the middle of the two knuckle centres (a fraction of the picture's height). floor: the highest y that still
// counts as in front of his chest (chin on two fists is above it). From body proportion, not from data: the open event logs y and brow.
data class FistPlace(val y: Float, val floor: Float) { val low: Boolean get() = y >= floor }
fun fistPlace(p: FistPair, brow: Float) = FistPlace((knuckles(p.l).y + knuckles(p.r).y) / 2, brow + F_BELOW_BROW * p.hs)

// Two fists together, held still in front of his chest: the one start of every game (it opens the game menu, GameMenu.kt). No thumb
// wiggle. His brow must be known (a face seen in the last 5 s): with no brow a fist pair does not count at all. The pair (fistPairOf, low enough) must be there for HOLD_MS on at least MIN_FRAMES frames and on 4 of every 5 frames since the
// hold began, never away for over LOST_MS, no gap over GAP_MS between frames, each fist's knuckles within STILL hand sizes of where the
// hold began.
class FistHold {
    private var from = -1L   // when this hold began (its first frame with the pair)
    private var lastAt = -1L // the last frame of any kind
    private var pairAt = -1L // the last frame with the pair
    private var total = 0    // frames since the hold began
    private var good = 0     // of those, frames with the pair
    private var l0: Pt? = null; private var r0: Pt? = null
    private var place: FistPlace? = null
    private var browSeen: Float? = null
    private var highFrom = -1L // since when a fist pair has been seen above the floor
    val left = ArrayDeque<HandFrame>(); val right = ArrayDeque<HandFrame>() // the frames of this hold, for Hub's log
    var last: FistPair? = null; private set
    var highNote = ""; private set // what the too-high pair looked like, for the log
    val holding: Boolean get() = from >= 0
    val heldMs: Long get() = if (from < 0) 0L else pairAt - from
    fun highMs(now: Long): Long = if (highFrom < 0) 0L else now - highFrom
    // What was seen: gap, level (hand sizes), y, brow, the share of frames with the pair, ms held.
    fun numbers(): List<Float> = listOf(last?.gap ?: 0f, last?.level ?: 0f, place?.y ?: 0f, browSeen ?: -1f, if (total == 0) 0f else good.toFloat() / total, heldMs.toFloat())

    private fun drop() { from = -1L; lastAt = -1L; pairAt = -1L; total = 0; good = 0; l0 = null; r0 = null; left.clear(); right.clear(); last = null; place = null; browSeen = null }
    fun reset() { drop(); highFrom = -1L }

    // true on the frame that completes the hold: the caller reads left, right and numbers(), then calls reset().
    fun onFrame(hands: List<HandFrame>, now: Long, brow: Float?): Boolean {
        if (lastAt >= 0 && now - lastAt > GAP_MS) reset()
        lastAt = now
        val seen = if (brow != null && hands.size == 2) fistPairOf(hands[0], hands[1], MENU_GAP_MIN) else null
        val at = if (seen != null && brow != null) fistPlace(seen, brow) else null
        val p = seen?.takeIf { at != null && at.low }
        if (seen != null && at != null && !at.low) { if (highFrom < 0) highFrom = now; highNote = "y ${f2(at.y)}, floor ${f2(at.floor)}, gap ${f2(seen.gap)}, level ${f2(seen.level)}" } else highFrom = -1L
        if (p == null) {
            if (from >= 0) { total++; if (now - pairAt > LOST_MS) { drop(); lastAt = now } }
            return false
        }
        val kl = knuckles(p.l); val kr = knuckles(p.r)
        val a = l0; val b = r0
        if (from < 0 || a == null || b == null || fGap(kl, a) > STILL * p.hs || fGap(kr, b) > STILL * p.hs) { drop(); lastAt = now; from = now; l0 = kl; r0 = kr }
        pairAt = now; total++; good++; last = p; place = at; browSeen = brow
        left.addLast(p.l); right.addLast(p.r)
        if (left.size > KEEP) { left.removeFirst(); right.removeFirst() }
        return now - from >= HOLD_MS && good >= MIN_FRAMES && good * 5 >= total * 4
    }

    companion object {
        const val HOLD_MS = 1000L
        private const val MIN_FRAMES = 8
        private const val LOST_MS = 300L
        private const val GAP_MS = 300L
        private const val STILL = 0.4f
        private const val KEEP = 40
    }
}
