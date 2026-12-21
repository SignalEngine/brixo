package app.hub.desk

import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min

// "He waved" and "he saluted", worked out from the hand's 21 landmarks (MediaPipe order, image coords 0..1, y down).
// Pure Kotlin: no camera and no MediaPipe here, so the rules are unit tested on the JVM (GestureTest).
data class Pt(val x: Float, val y: Float)
data class HandFrame(val ms: Long, val pts: List<Pt>)
enum class GestureKind { WAVE, SALUTE }

private const val WRIST = 0
private const val MIDDLE_MCP = 9
private const val INDEX_TIP = 8
private const val MIDDLE_TIP = 12
private const val PINKY_TIP = 20
private val TIPS = listOf(8, 12, 16, 20)
private val FINGERS = listOf(8 to 6, 12 to 10, 16 to 14, 20 to 18) // tip to PIP joint: index, middle, ring, pinky

private fun dist(a: Pt, b: Pt) = hypot(a.x - b.x, a.y - b.y)

// Every length below is in hand sizes, so a far hand and a near hand follow the same rules.
fun handSize(f: HandFrame) = dist(f.pts[WRIST], f.pts[MIDDLE_MCP])

// The middle of the 4 fingertips. A real wave swings from the wrist, so the wrist itself barely moves: the fingertips do.
fun tipsMid(f: HandFrame) = Pt(TIPS.map { f.pts[it].x }.average().toFloat(), TIPS.map { f.pts[it].y }.average().toFloat())

// A finger is extended when its tip is at least 15% farther from the wrist than its PIP joint.
fun fingersExtended(f: HandFrame) = handSize(f) > 0f && FINGERS.all { (tip, pip) -> dist(f.pts[tip], f.pts[WRIST]) >= 1.15f * dist(f.pts[pip], f.pts[WRIST]) }

// All 4 fingers out and pointing up: the middle fingertip is at least 0.8 hand sizes above the wrist.
fun isOpenPalm(f: HandFrame) = fingersExtended(f) && f.pts[WRIST].y - f.pts[MIDDLE_TIP].y >= 0.8f * handSize(f)

// All 4 fingers out and together: index tip to pinky tip is at most 1.0 hand sizes.
fun isFlatHand(f: HandFrame) = fingersExtended(f) && dist(f.pts[INDEX_TIP], f.pts[PINKY_TIP]) <= 1.0f * handSize(f)

class GestureRules(private val cooldownMs: Long = 4000) {
    private val frames = ArrayDeque<HandFrame>() // the last WINDOW_MS of hand frames
    private var lastFire: Long? = null
    private var armed = true // false after a fire until the hand leaves the pose: 11-22 one held hand saluted 9 times, 4 s apart

    // f: this frame's hand, null = no hand (the windows are cleared). faceTopY: his brow's y in the frame, when known.
    fun onFrame(f: HandFrame?, faceTopY: Float?): GestureKind? {
        if (f == null || f.pts.size < 21) { frames.clear(); armed = true; return null }
        if (!armed) { if (!isFlatHand(f) && !isOpenPalm(f)) armed = true else return null }
        frames.addLast(f)
        while (f.ms - frames.first().ms > WINDOW_MS) frames.removeFirst()
        if (lastFire?.let { f.ms - it < cooldownMs } == true) return null // after a fire, nothing of any kind
        val kind = if (isWave()) GestureKind.WAVE else if (isSalute(faceTopY)) GestureKind.SALUTE else null
        if (kind != null) { lastFire = f.ms; frames.clear(); armed = false }
        return kind
    }

    // An open palm (the frames since the hand last closed, with up to MISSES blurred frames skipped), the fingertips going side to side:
    // at least 2 turns, each swing at least SWING hand sizes. Up and down (a scratch, a face rub) is not a wave: the fingertips' y stays within 1 hand size.
    private fun isWave(): Boolean {
        val run = ArrayDeque<HandFrame>(); var misses = 0
        for (f in frames.asReversed()) { if (isOpenPalm(f)) run.addFirst(f) else if (++misses > MISSES) break }
        if (run.size < MIN_FRAMES) return false
        val hs = run.map(::handSize).average().toFloat()
        val pts = run.map(::tipsMid)
        if (pts.maxOf { it.y } - pts.minOf { it.y } > Y_RANGE * hs) return false
        val swing = SWING * hs
        val x0 = pts.first().x
        var dir = 0; var lo = x0; var hi = x0; var end = x0; var turns = 0 // end: the far point of the swing now running
        for (p in pts) {
            val x = p.x
            if (dir == 0) { // no swing yet: the first move of a full swing's length sets the direction
                lo = min(lo, x); hi = max(hi, x)
                if (x - lo >= swing) { dir = 1; end = x } else if (hi - x >= swing) { dir = -1; end = x }
            } else if ((x - end) * dir > 0) end = x
            else if ((end - x) * dir >= swing) { dir = -dir; end = x; turns++ } // came back a full swing: one turn
        }
        return turns >= MIN_TURNS
    }

    // A flat hand at the brow, held still: every frame of the last HOLD_MS is in the pose and the wrist stays within 0.25 hand sizes.
    private fun isSalute(faceTopY: Float?): Boolean {
        val now = frames.last()
        val still = STILL * handSize(now)
        for (f in frames.asReversed()) {
            if (!salutePose(f, faceTopY) || dist(f.pts[WRIST], now.pts[WRIST]) > still) return false
            if (now.ms - f.ms >= HOLD_MS) return true
        }
        return false
    }

    // Flat hand, its highest point in the top 60% of the frame (and at his brow, when that is known),
    // the fingers pointing sideways or a little up: 0 to 75 degrees from level. Straight up is a wave pose, not a salute.
    private fun salutePose(f: HandFrame, faceTopY: Float?): Boolean {
        if (!isFlatHand(f)) return false
        val top = f.pts.minOf { it.y }
        if (top > TOP_MAX || (faceTopY != null && abs(top - faceTopY) > BROW_BAND)) return false
        val w = f.pts[WRIST]; val t = f.pts[MIDDLE_TIP]
        val deg = Math.toDegrees(atan2((w.y - t.y).toDouble(), abs(t.x - w.x).toDouble()))
        return deg in 0.0..75.0
    }

    companion object {
        private const val WINDOW_MS = 1500L
        private const val MIN_FRAMES = 6
        private const val MIN_TURNS = 2
        private const val MISSES = 2
        private const val SWING = 0.5f
        private const val Y_RANGE = 1.0f
        private const val HOLD_MS = 400L
        private const val STILL = 0.25f
        private const val TOP_MAX = 0.6f
        private const val BROW_BAND = 0.2f
    }
}
