package app.hub.desk

import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min

// Rock paper scissors, the seeing part: which shape a hand is, the read of a throw over a short run of frames, and fist pumps.
// Pure Kotlin on the same 21 hand points as Gesture.kt (image coords, y down); lengths are in hand sizes. Unit tested on the JVM (RpsTest, RpsRealClipsTest).
enum class Shape { ROCK, PAPER, SCISSORS }

private const val W = 0 // wrist
private val TIP_PIP = listOf(8 to 6, 12 to 10, 16 to 14, 20 to 18) // index, middle, ring, pinky
private const val FINGER_OUT = 1.15f // the same line as fingersExtended in Gesture.kt
private const val FINGER_IN = 1.0f
private const val MIN_VOTES = 3
private const val SHARE = 0.6f
private fun far(a: Pt, b: Pt) = hypot(a.x - b.x, a.y - b.y)

// Each of the 4 fingers: 1 = out (its tip is at least 1.15 x farther from the wrist than its PIP joint), -1 = curled in (the tip is no farther
// than the PIP), 0 = in between (half open, or pointing at the camera).
fun fingerStates(f: HandFrame): List<Int> = TIP_PIP.map { (tip, pip) ->
    val t = far(f.pts[tip], f.pts[W]); val p = far(f.pts[pip], f.pts[W])
    if (t >= FINGER_OUT * p) 1 else if (t <= FINGER_IN * p) -1 else 0
}

// Paper: all 4 fingers out. Scissors: index and middle out, ring and pinky not. Rock: none out and at least 3 clearly curled.
// Anything else (3 fingers, one pointing finger, a hand end-on to the camera) is null: never guessed.
fun shapeOf(f: HandFrame): Shape? {
    if (f.pts.size < 21 || handSize(f) <= 0f) return null
    val s = fingerStates(f)
    val out = s.count { it == 1 }
    return when {
        out == 4 -> Shape.PAPER
        out == 2 && s[0] == 1 && s[1] == 1 -> Shape.SCISSORS
        out == 0 && s.count { it == -1 } >= 3 -> Shape.ROCK
        else -> null
    }
}

// A closed hand for pumping: at most one finger out (a blurred frame can show one).
fun isFist(f: HandFrame) = f.pts.size >= 21 && handSize(f) > 0f && fingerStates(f).count { it == 1 } <= 1

fun beats(a: Shape, b: Shape) = (a == Shape.ROCK && b == Shape.SCISSORS) || (a == Shape.PAPER && b == Shape.ROCK) || (a == Shape.SCISSORS && b == Shape.PAPER)

// What a run of hand frames was read as. A shape is read when it has at least 3 frames, no other shape ties it, and either it has 60% of the
// frames, or no other shape has a frame at all and it is still seen in the later half of the frames. Frames with no clear shape then do not
// count against it: 3 scissors and 3 unclear is scissors. A fist seen only while the hand was still opening is not rock.
data class HandRead(val shape: Shape?, val rock: Int, val paper: Int, val scissors: Int, val none: Int)

fun readThrow(frames: List<HandFrame>): HandRead {
    val shapes = frames.map(::shapeOf)
    val r = shapes.count { it == Shape.ROCK }; val p = shapes.count { it == Shape.PAPER }; val s = shapes.count { it == Shape.SCISSORS }
    val top = max(r, max(p, s))
    val shape = if (top < MIN_VOTES || listOf(r, p, s).count { it == top } != 1) null else if (top == r) Shape.ROCK else if (top == p) Shape.PAPER else Shape.SCISSORS
    val alone = shape != null && r + p + s == top && shapes.drop(shapes.size / 2).any { it == shape }
    val clear = shape != null && (top >= SHARE * frames.size || alone)
    return HandRead(if (clear) shape else null, r, p, s, shapes.count { it == null })
}

// Why a run of pumps was dropped, with the numbers, for Hub's log. why: "gap" (the next pump was too late), "lost" (no hand for over LOST_MS),
// "open" (the hand was not a fist for over OPEN_MS), "side" (the wrist went more sideways than down). had: pumps counted so far. ms: since the
// last counted pump. gone: ms since the last frame with a hand. best: the farthest the fist went down since it was last at the top; rise: how far
// it came back up from the bottom of the last pump (both in hand sizes). side: sideways travel / up-down travel of the run. low: the lowest any
// hand point reached in the run, as a fraction of the picture's height (over 1 = below the picture).
data class PumpDrop(val why: String, val had: Int, val ms: Long, val gone: Long, val best: Float, val rise: Float, val side: Float, val low: Float)

// Fist pumps: the wrist of a closed hand goes down (image y grows) by at least STROKE hand sizes, and must come back up by REARM before the next
// one counts. A run is dropped when the next pump is over GAP_MS late, the hand is lost for over LOST_MS, it is open for over OPEN_MS, or the wrist
// went more sideways than down (a head scratch, a rub).
// lenient (a game is on, he is playing): a lost hand does not drop a run that has a pump in it, and the gap is GAME_GAP_MS. From the live game of
// 2026-11-17: 4 counts were dropped 412-486 ms after a counted pump (the fist was lost at the bottom of the stroke), and his own pumps came up to
// 1278 ms apart, so one pump that was not seen always passed 1500 ms. Starts from idle are never lenient.
class PumpCounter {
    private val strokes = ArrayDeque<Long>() // when each down-stroke of this run was seen
    private var armed = true                 // looking for the next down-stroke (false: waiting for the fist to come back up)
    private var has = false                  // a fist has been seen since the last reset
    private var top = 0f; private var bottom = 0f
    private var xMin = 0f; private var xMax = 0f; private var yMin = 0f; private var yMax = 0f // where the wrist has been since the top of the first stroke
    private var openFrom = -1L               // since when the hand in view has not been a fist
    private var lastHand = -1L
    private var best = 0f; private var rise = 0f; private var low = 0f // the numbers of lastDrop, kept as the run goes
    val firstAt: Long? get() = strokes.firstOrNull()
    var lastDrop: PumpDrop? = null; private set // the last run that was dropped with a pump in it

    fun reset() { strokes.clear(); armed = true; has = false; openFrom = -1L; lastHand = -1L; best = 0f; rise = 0f; low = 0f }

    // The pumps so far in this run, when that changed on this frame: 1, 2, 3, or 0 (a run was dropped). null = no change.
    fun onFrame(f: HandFrame?, now: Long, lenient: Boolean = false): Int? {
        if (strokes.isNotEmpty() && now - strokes.last() > (if (lenient) GAME_GAP_MS else GAP_MS)) return drop("gap", now)
        if (f == null || f.pts.size < 21) { openFrom = -1L; return if (lastHand >= 0 && now - lastHand > LOST_MS && !(lenient && strokes.isNotEmpty())) drop("lost", now) else null } // a frame with no hand is not time the hand was seen open (review P2)
        lastHand = now
        if (!isFist(f)) { if (openFrom < 0) openFrom = now; return if (now - openFrom > OPEN_MS) drop("open", now) else null }
        openFrom = -1L
        val hs = handSize(f); val x = f.pts[W].x; val y = f.pts[W].y; val deep = f.pts.maxOf { it.y }
        if (!has) { has = true; start(x, y, deep); return null }
        xMin = min(xMin, x); xMax = max(xMax, x); yMin = min(yMin, y); yMax = max(yMax, y); low = max(low, deep)
        if (!armed) { bottom = max(bottom, y); rise = max(rise, (bottom - y) / hs); if (bottom - y >= REARM * hs) { armed = true; top = y; best = 0f }; return null }
        if (y < top) { if (strokes.isEmpty()) start(x, y, deep) else top = y; return null }
        best = max(best, (y - top) / hs)
        if (y - top < STROKE * hs) return null
        if (xMax - xMin > SIDE * (yMax - yMin)) return drop("side", now)
        armed = false; bottom = y; rise = 0f; strokes.addLast(now)
        return strokes.size
    }

    private fun start(x: Float, y: Float, deep: Float) { armed = true; top = y; xMin = x; xMax = x; yMin = y; yMax = y; best = 0f; rise = 0f; low = deep }
    private fun drop(why: String, now: Long): Int? {
        val had = strokes.size
        if (had > 0) lastDrop = PumpDrop(why, had, now - strokes.last(), if (lastHand >= 0) now - lastHand else 0L, best, rise, if (yMax > yMin) (xMax - xMin) / (yMax - yMin) else 0f, low)
        reset()
        return if (had > 0) 0 else null
    }

    companion object {
        private const val STROKE = 0.5f
        private const val REARM = 0.3f
        private const val SIDE = 0.75f
        private const val GAP_MS = 1500L
        private const val GAME_GAP_MS = 2600L // twice his slowest logged pump-to-pump time (1278 ms): one pump that is not seen does not drop the count
        private const val LOST_MS = 400L
        private const val OPEN_MS = 250L
    }
}
