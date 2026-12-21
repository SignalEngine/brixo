package app.hub.desk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.cos
import kotlin.math.sin

class RpsTest {
    // A synthetic hand (the GestureTest hand), each finger out or curled: out = index, middle, ring, pinky. unsure: the not-out fingers are half open.
    private fun hand(out: List<Boolean>, wx: Float = .5f, wy: Float = .5f, ms: Long = 0, size: Float = 0.1f, angle: Float = 90f, side: Int = 1, unsure: Boolean = false): HandFrame {
        val a = Math.toRadians(angle.toDouble())
        val ux = side * cos(a).toFloat(); val uy = -sin(a).toFloat()
        val vx = side * -uy; val vy = side * ux
        fun pt(along: Float, across: Float) = Pt(wx + size * (along * ux + across * vx), wy + size * (along * uy + across * vy))
        fun mix(p: Pt, q: Pt, t: Float) = Pt(p.x + (q.x - p.x) * t, p.y + (q.y - p.y) * t)
        val pts = mutableListOf(pt(0f, 0f), pt(.25f, -.35f), pt(.5f, -.6f), pt(.75f, -.75f), pt(.95f, -.85f))
        listOf(-.45f, -.1f, .2f, .55f).forEachIndexed { i, k ->
            val mcp = pt(1f, k * .7f)
            if (out[i]) { val tip = pt(1.95f, k * 1.2f); pts += listOf(mcp, mix(mcp, tip, .45f), mix(mcp, tip, .75f), tip) }
            else pts += listOf(mcp, pt(1.4f, k * .7f), pt(1.3f, k * .7f), pt(if (unsure) 1.5f else 1.05f, k * .7f))
        }
        return HandFrame(ms, pts)
    }
    private val ROCK = listOf(false, false, false, false); private val PAPER = listOf(true, true, true, true); private val SCISSORS = listOf(true, true, false, false)
    // A fist pumping: the wrist's y offset in hand sizes repeats 0, 1, 2, 1 (one pump every 4 frames).
    private fun pumping(frames: Int, stepMs: Long = 100, size: Float = 0.1f, amp: Float = 1f, out: List<Boolean> = ROCK) =
        (0 until frames).map { i -> hand(out, wy = .4f + size * amp * listOf(0f, 1f, 2f, 1f)[i % 4], ms = i * stepMs, size = size) }
    private fun counts(frames: List<HandFrame?>, stepMs: Long = 100, c: PumpCounter = PumpCounter()) = frames.mapIndexedNotNull { i, f -> c.onFrame(f, f?.ms ?: i * stepMs) }

    @Test fun everyShapeAtEveryAngleSizeAndSideIsRight() {
        var n = 0
        for ((shape, out) in listOf(Shape.ROCK to ROCK, Shape.PAPER to PAPER, Shape.SCISSORS to SCISSORS)) for (angle in listOf(60f, 90f, 120f)) for (size in listOf(.04f, .1f, .2f)) for (side in listOf(1, -1)) {
            assertEquals("$shape angle $angle size $size side $side", shape, shapeOf(hand(out, size = size, angle = angle, side = side))); n++
        }
        assertEquals(54, n)
    }

    @Test fun threeFingersOrOnePointingFingerIsNoShape() {
        assertNull(shapeOf(hand(listOf(true, true, true, false))))
        assertNull(shapeOf(hand(listOf(true, false, false, false))))
    }

    @Test fun aHalfOpenHandIsNotGuessedAsRock() {
        val h = hand(ROCK, unsure = true)
        assertNull(shapeOf(h))
        assertEquals(listOf(0, 0, 0, 0), fingerStates(h))
        assertTrue(isFist(h))
    }

    @Test fun scissorsWithHalfOpenRingAndPinkyIsStillScissors() = assertEquals(Shape.SCISSORS, shapeOf(hand(SCISSORS, unsure = true)))

    @Test fun beatsTable() {
        assertTrue(beats(Shape.ROCK, Shape.SCISSORS)); assertTrue(beats(Shape.PAPER, Shape.ROCK)); assertTrue(beats(Shape.SCISSORS, Shape.PAPER))
        assertFalse(beats(Shape.SCISSORS, Shape.ROCK)); assertFalse(beats(Shape.ROCK, Shape.PAPER)); assertFalse(beats(Shape.PAPER, Shape.SCISSORS))
        for (s in Shape.values()) assertFalse(beats(s, s))
    }

    @Test fun readIsTheMajority() {
        val frames = List(9) { hand(PAPER) } + List(2) { hand(ROCK, unsure = true) } + hand(ROCK)
        assertEquals(HandRead(Shape.PAPER, 1, 9, 0, 2), readThrow(frames))
    }

    @Test fun readNeedsThreeFramesAndSixtyPercent() {
        assertNull(readThrow(List(2) { hand(PAPER) }).shape)
        assertNull(readThrow(List(5) { hand(PAPER) } + List(4) { hand(ROCK) }).shape) // 56%
        assertEquals(Shape.PAPER, readThrow(List(6) { hand(PAPER) } + List(4) { hand(ROCK) }).shape)
        assertNull(readThrow(List(3) { hand(ROCK) } + List(3) { hand(PAPER) }).shape) // a tie
        assertEquals(HandRead(null, 0, 0, 0, 0), readThrow(emptyList()))
    }

    @Test fun unclearFramesDoNotCountAgainstTheOnlyShapeSeen() =
        assertEquals(HandRead(Shape.SCISSORS, 0, 0, 3, 3), readThrow(List(2) { hand(SCISSORS) } + List(3) { hand(ROCK, unsure = true) } + hand(SCISSORS)))

    @Test fun aShapeSeenOnlyWhileTheHandWasOpeningIsNotRead() =
        assertNull(readThrow(List(3) { hand(ROCK) } + List(4) { hand(ROCK, unsure = true) }).shape)

    @Test fun anotherShapeInTheFramesKeepsTheSixtyPercentRule() =
        assertNull(readThrow(List(3) { hand(SCISSORS) } + hand(PAPER) + List(3) { hand(ROCK, unsure = true) }).shape)

    @Test fun threePumpsCountOneTwoThree() {
        assertEquals(listOf(1, 2, 3), counts(pumping(10)))
        val c = PumpCounter(); counts(pumping(10), c = c)
        assertEquals(100L, c.firstAt)
    }

    @Test fun pumpsFarNearAndAtSixFps() {
        assertEquals(listOf(1, 2, 3), counts(pumping(10, size = .04f)))
        assertEquals(listOf(1, 2, 3), counts(pumping(10, size = .2f)))
        assertEquals(listOf(1, 2, 3), counts(pumping(10, stepMs = 167), stepMs = 167))
    }

    @Test fun oneBlurredFrameDoesNotResetTheCount() {
        val frames: List<HandFrame?> = pumping(10).mapIndexed { i, f -> if (i == 3) null else f }
        assertEquals(listOf(1, 2, 3), counts(frames))
    }

    @Test fun aLostHandDropsTheRun() = assertEquals(listOf(1, 2, 0), counts(pumping(6) + List<HandFrame?>(5) { null }))

    @Test fun aPauseDropsTheRun() {
        val still = pumping(3).last()
        assertEquals(listOf(1, 0), counts(pumping(3) + (300L..2000L step 100).map { still.copy(ms = it) }))
    }

    @Test fun inAGameALostHandDoesNotDropARunWithAPumpInIt() {
        val c = PumpCounter()
        val got = (pumping(6) + List<HandFrame?>(5) { null }).mapIndexedNotNull { i, f -> c.onFrame(f, i * 100L, lenient = true) }
        assertEquals(listOf(1, 2), got)
    }

    @Test fun inAGameTheGapIsTwoPointSixSeconds() {
        val still = pumping(3).last(); val c = PumpCounter()
        val got = (pumping(3) + (300L..2700L step 100).map { still.copy(ms = it) }).mapNotNull { c.onFrame(it, it.ms, lenient = true) }
        assertEquals(listOf(1), got)
        assertEquals(0, c.onFrame(still.copy(ms = 2900), 2900, lenient = true))
    }

    @Test fun inAGameALostHandBetweenTwoBlurredFramesIsNotOpenTime() { // review P2: no-hand frames do not run the open timer
        val still = pumping(3).last(); val c = PumpCounter()
        val blur = { ms: Long -> hand(SCISSORS, wx = still.pts[0].x, wy = still.pts[0].y, ms = ms) }
        val frames: List<Pair<HandFrame?, Long>> = pumping(3).map { it to it.ms } + listOf(blur(350) to 350L) + (400L..1100L step 100).map { null to it } + listOf(blur(1150) to 1150L)
        assertEquals(listOf(1), frames.mapNotNull { (f, ms) -> c.onFrame(f, ms, lenient = true) })
    }

    @Test fun inAGameALostHandWithNoPumpYetStillResets() {
        val c = PumpCounter()
        c.onFrame(pumping(1)[0], 0, lenient = true); c.onFrame(null, 500, lenient = true)
        val got = pumping(10).mapNotNull { c.onFrame(it.copy(ms = it.ms + 1000), it.ms + 1000, lenient = true) }
        assertEquals(listOf(1, 2, 3), got)
    }

    @Test fun aDroppedRunSaysWhyWithTheNumbers() {
        val c = PumpCounter()
        assertEquals(null, c.lastDrop)
        (pumping(6) + List<HandFrame?>(5) { null }).forEachIndexed { i, f -> c.onFrame(f, i * 100L) }
        val d = c.lastDrop!!
        assertEquals("lost", d.why); assertEquals(2, d.had); assertTrue(d.gone > 400)
        assertEquals(.6f, d.low, .001f)
    }

    @Test fun anOpenHandPumpingCountsNothing() = assertEquals(emptyList<Int>(), counts(pumping(12, out = PAPER)))

    @Test fun smallBobsCountNothing() = assertEquals(emptyList<Int>(), counts(pumping(12, amp = .2f)))

    @Test fun aHeadScratchNeverReachesThree() {
        fun swing(i: Int, per: Int): Float { val p = i % (2 * per); return ((if (p <= per) p else 2 * per - p).toFloat() / per - .5f) * 1.5f }
        val frames = (0 until 20).map { i -> hand(ROCK, wx = .5f + .1f * swing(i, 3), wy = .3f + .1f * swing(i, 2), ms = i * 100L) }
        assertFalse(counts(frames).contains(3))
    }
}
