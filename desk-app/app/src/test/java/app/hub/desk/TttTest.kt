package app.hub.desk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

// Noughts and crosses, the seeing part (Ttt.kt): crossed forearms and their hold, the primary hand, pointing, the cursor.
class TttTest {
    // The times where the hold completed (reset after each). Frame i is at times[i], else i * stepMs.
    private fun holds(frames: List<List<HandFrame>>, stepMs: Long = 100, times: List<Long>? = null): List<Long> {
        val h = CrossHold(); val out = mutableListOf<Long>()
        frames.forEachIndexed { i, f -> val now = times?.get(i) ?: i * stepMs; if (h.onFrame(f, now)) { out += now; h.reset() } }
        return out
    }
    private val unit = Cursor.STEP * handSize(tAim(.5f, .5f, 0f, T_POINT))
    // A pointing hand moved by squares in the picture.
    private fun at(dx: Float, dy: Float) = tAim(.5f + dx * unit, .5f + dy * unit, 0f, T_POINT)
    private fun settle(c: Cursor, f: HandFrame, from: Long): Long { repeat(14) { c.onFrame(f, from + it * 100) }; return from + 1400 }
    private fun started(): Cursor = Cursor().also { it.onFrame(at(0f, 0f), 0) }

    @Test fun crossedArmsAreSeenAtEveryAngleDepthTiltSizeAndMirror() {
        var n = 0
        for (half in listOf(30f, 40f, 50f)) for (behind in listOf(.8f, 1.1f, 1.4f)) for (tilt in listOf(-20f, 0f, 20f)) for (size in listOf(.05f, .12f))
            for ((sl, sr) in listOf(1 to -1, -1 to 1, 1 to 1, -1 to -1)) for (out in listOf(T_FIST, T_FLAT)) {
                val p = tCrossed(half, behind, tilt, size, sl, sr, out)
                val what = "half $half behind $behind tilt $tilt size $size sides $sl/$sr out $out"
                assertNotNull(what, crossOf(p[0], p[1])); assertNotNull("$what (swapped)", crossOf(p[1], p[0]))
                n++
            }
        assertEquals(432, n)
    }

    @Test fun theCrossSaysWhatItSaw() {
        val p = tCrossed(half = 40f, behind = 1.1f)
        val c = crossOf(p[0], p[1])!!
        assertTrue("$c", c.deg in 70f..90f && c.tilt <= 6f && c.behindL in .8f..1.4f && c.behindR in .8f..1.4f)
    }

    @Test fun uncrossedHandsAreNeverAnX() {
        val far = tCrossed()[1].pts[0]
        val pairs = mapOf(
            "raised" to (tAim(.4f, .6f, 0f) to tAim(.7f, .6f, 0f)),
            "raised V 20" to (tAim(.3f, .6f, -20f) to tAim(.9f, .6f, 20f)),
            "raised V 45" to (tAim(.2f, .6f, -45f) to tAim(1f, .6f, 45f)),
            "clapping" to (tAim(.5f, .6f, 0f, T_FLAT) to tAim(.56f, .6f, 0f, T_FLAT)),
            "praying" to (tAim(.5f, .6f, 10f, T_FLAT) to tAim(.58f, .6f, -10f, T_FLAT)),
            "steeple" to (tAim(.4f, .6f, 40f, T_FLAT) to tAim(.8f, .6f, -40f, T_FLAT)),
            "chin on hands" to (tAim(.49f, .6f, -40f, T_FLAT) to tAim(.51f, .6f, 40f, T_FLAT)),
            "folded arms" to (tAim(.4f, .6f, -85f) to tAim(.8f, .6f, 85f)),
            "crossed pointing down" to (tAim(.4f, .6f, -135f) to tAim(.8f, .6f, 135f)),
            "one near, one far" to (tCrossed()[0] to tAim(far.x, far.y, 40f, size = .25f)),
            "not level" to (tAim(.5f, .5f, -40f) to tAim(.7f, .9f, 40f)),
        )
        for ((name, p) in pairs) { assertNull(name, crossOf(p.first, p.second)); assertNull("$name (swapped)", crossOf(p.second, p.first)) }
    }

    @Test fun theXMustBeHeldEightTenthsOfASecond() = assertEquals(listOf(800L), holds(List(12) { tCrossed() }))

    @Test fun twoBlurredFramesDoNotBreakTheHold() =
        assertEquals(listOf(800L), holds(List(12) { if (it == 3 || it == 4) listOf(tCrossed()[0]) else tCrossed() }))

    @Test fun threeMissingFramesStartTheHoldAgain() =
        assertEquals(listOf(1400L), holds(List(20) { if (it in 3..5) emptyList() else tCrossed() }))

    @Test fun armsThatMoveAreNotAHold() = assertEquals(emptyList<Long>(), holds(List(30) { tCrossed(cx = .3f + .08f * it) }))

    @Test fun aGapInTheFramesStartsAgain() {
        val times = listOf(0L, 100, 200, 300, 400) + (900L..1800L step 100)
        assertEquals(listOf(1700L), holds(List(times.size) { tCrossed() }, times = times))
    }

    @Test fun oneHandNeverStartsIt() = assertEquals(emptyList<Long>(), holds(List(30) { listOf(tCrossed()[0]) }))

    @Test fun primaryHandIsTheOnlyHandOrTheOneItWasBefore() {
        val small = tAim(.3f, .5f, 0f, T_FLAT, size = .08f); val big = tAim(.7f, .5f, 0f, T_FLAT, size = .12f)
        assertNull(primaryHand(emptyList(), null))
        assertSame(small, primaryHand(listOf(small), big))
        assertSame(big, primaryHand(listOf(small, big), null))
        assertSame(small, primaryHand(listOf(small, big), tAim(.32f, .5f, 0f)))
    }

    @Test fun pointingIsTheIndexFingerAlone() {
        for (a in listOf(60f, 90f, 120f)) for (s in listOf(.04f, .1f, .2f)) for (d in listOf(1, -1))
            assertTrue("angle $a size $s side $d", isPointing(tHand(T_POINT, angle = a, size = s, side = d)))
        assertTrue(isPointing(tHand(T_POINT, unsure = true)))
        for (out in listOf(T_FIST, T_FLAT, listOf(true, true, false, false), listOf(true, true, true, false))) assertFalse("$out", isPointing(tHand(out)))
    }

    @Test fun theFirstPointingFrameIsTheCentre() {
        val c = Cursor()
        assertTrue(c.onFrame(at(0f, 0f), 0)); assertEquals(4, c.cell)
        assertFalse(c.onFrame(at(0f, 0f), 100))
    }

    @Test fun oneStepIsOnePointTwoHandSizesMirrored() {
        // picture left = his right
        for ((dx, dy, cell) in listOf(Triple(-1.08f, 0f, 5), Triple(1.08f, 0f, 3), Triple(0f, 1.08f, 7), Triple(0f, -1.08f, 1))) {
            val c = started(); settle(c, at(dx, dy), 100)
            assertEquals("moved $dx, $dy", cell, c.cell)
        }
    }

    @Test fun aShakyFingerDoesNotJumpSquares() {
        val c = started()
        repeat(20) { assertFalse("frame $it", c.onFrame(if (it % 2 == 0) at(.5f, 0f) else at(-.5f, 0f), 100L + it * 100)) }
        assertEquals(4, c.cell)
    }

    @Test fun aFingerOnTheLineStaysPut() {
        val c = started(); var t = 100L
        for ((dx, cell) in listOf(-.6f to 4, -.7f to 5, -.4f to 5, -.3f to 4)) { t = settle(c, at(dx, 0f), t); assertEquals("at $dx", cell, c.cell) }
    }

    @Test fun pastTheEdgeItStopsAndComesStraightBack() {
        val c = started()
        var t = settle(c, at(-3f, 0f), 100); assertEquals(5, c.cell)
        t = settle(c, at(-2f, 0f), t); assertEquals(4, c.cell)
    }

    @Test fun aLostHandKeepsTheCursorThenItComesBackWhereItWas() {
        val c = started()
        val t = settle(c, at(-1.08f, 0f), 100) - 100 // the last pointing frame
        assertEquals(5, c.cell)
        assertFalse(c.onFrame(null, t + 400)); assertEquals(5, c.cell)
        assertTrue(c.onFrame(null, t + 500)); assertEquals(-1, c.cell)
        assertTrue(c.onFrame(at(1f, 1f), t + 600)); assertEquals(5, c.cell)
        c.reset()
        c.onFrame(at(1f, 1f), t + 700); assertEquals(4, c.cell)
    }
}
