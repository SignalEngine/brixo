package app.hub.desk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

// The focus break's seeing part (Focus.kt): the fists-and-thumbs start and the column cursor, on hand-built hands (FocusHands.kt).
class FocusTest {
    private fun starts(frames: List<List<HandFrame>>, stepMs: Long = 100, times: List<Long>? = null): List<Long> {
        val h = ThumbHold(); val out = mutableListOf<Long>()
        frames.forEachIndexed { i, f -> val now = times?.get(i) ?: (i * stepMs); if (h.onFrame(f, now)) { out += now; h.reset() } }
        return out
    }
    private fun run(n: Int, f: (Int) -> List<HandFrame>) = starts(List(n, f))
    private val unit = ColCursor.STEP * handSize(tAim(.5f, .5f, 0f, T_POINT))
    private fun at(dx: Float, dy: Float = 0f) = tAim(.5f + dx * unit, .5f + dy * unit, 0f, T_POINT)
    private fun settle(c: ColCursor, f: HandFrame, from: Long): Long { repeat(14) { c.onFrame(f, from + it * 100L) }; return from + 1400 }
    private fun started() = ColCursor().also { it.onFrame(at(0f), 0) }

    @Test fun fistsTogetherWithWigglingThumbsAlwaysStart() {
        var cases = 0
        for (gap in listOf(.7f, 1.0f, 1.3f)) for (size in listOf(.05f, .12f)) for (lean in listOf(0f, 20f, 40f))
            for ((sl, sr) in listOf(1 to -1, -1 to 1)) for (across in listOf(false, true)) for (amp in listOf(.2f, .35f)) for (period in listOf(4, 6)) {
                cases++
                val what = "gap $gap size $size lean $lean sides $sl/$sr across $across amp $amp period $period"
                val s = run(20) { fPair(it, gap, size, lean, sl, sr, amp, period, across) }
                assertTrue(what, s.isNotEmpty()); assertTrue("$what: ${s.first()}", s.first() <= 1300)
                assertTrue("$what reversed", run(20) { fPair(it, gap, size, lean, sl, sr, amp, period, across).reversed() }.isNotEmpty())
            }
        assertEquals(288, cases)
    }

    @Test fun theStartSaysWhatItSaw() {
        val h = ThumbHold(); var fired = false
        for (i in 0..8) if (h.onFrame(fPair(i), i * 100L)) {
            fired = true
            val n = h.numbers()
            assertTrue("gap ${n[0]}", n[0] in .9f..1.1f); assertTrue("level ${n[1]}", n[1] <= .05f)
            assertTrue("reach ${n[2]} ${n[3]}", n[2] >= .9f && n[3] >= .9f); assertTrue("turns ${n[4]} ${n[5]}", n[4] >= 3f && n[5] >= 3f)
            assertEquals(9, h.left.size); assertEquals(9, h.right.size)
        }
        assertTrue(fired)
    }

    @Test fun stillFistsNeverStart() = assertTrue(run(40) { fPair(0) }.isEmpty())
    @Test fun oneFistNeverStarts() = assertTrue(run(40) { listOf(fPair(it)[0]) }.isEmpty())

    @Test fun openHandsAndPrayingHandsNeverStart() {
        assertTrue(run(40) { fPair(it, out = T_FLAT) }.isEmpty())
        assertTrue(run(40) { listOf(fThumb(tAim(.5f, .6f, 10f, T_FLAT), 0f, -.6f - .4f * fTri(it, 4)), fThumb(tAim(.58f, .6f, -10f, T_FLAT), 0f, -.6f - .4f * fTri(it + 2, 4))) }.isEmpty())
    }

    @Test fun oneThumbAloneNeverStarts() = assertTrue(run(40) { listOf(fPair(it)[0], fPair(0)[1]) }.isEmpty())

    @Test fun fistsApartOverlappingOrStackedNeverStart() {
        assertTrue(run(40) { fPair(it, gap = 2.5f) }.isEmpty())
        assertTrue(run(40) { fPair(it, gap = .2f) }.isEmpty())
        assertTrue(run(40) { listOf(fThumb(fFist(.5f, .5f), 0f, -.6f - .4f * fTri(it, 4)), fThumb(fFist(.5f, .6f), 0f, -.6f - .4f * fTri(it + 2, 4))) }.isEmpty())
    }

    @Test fun tuckedThumbsAndSmallTwitchesNeverStart() {
        assertTrue(run(40) { fPair(it, rest = .1f, amp = .25f) }.isEmpty())
        assertTrue(run(40) { fPair(it, amp = .1f) }.isEmpty())
    }

    @Test fun fistsThatMoveAreNotAHold() = assertTrue(run(30) { fPair(it, cx = .3f + .05f * it) }.isEmpty())
    @Test fun theHoldNeedsEightTenthsOfASecond() = assertEquals(listOf(800L), run(12) { fPair(it) })

    @Test fun twoMissingFramesDoNotBreakTheHold() {
        val s = run(12) { if (it == 3 || it == 4) listOf(fPair(it)[0]) else fPair(it) }
        assertEquals("$s", 1, s.size); assertTrue("$s", s[0] in 800L..1200L)
    }

    @Test fun fourMissingFramesStartTheHoldAgain() {
        val s = run(24) { if (it in 3..6) emptyList() else fPair(it) }
        assertTrue(s.isNotEmpty()); assertTrue("$s", s.first() >= 1500)
    }

    @Test fun aGapInTheFramesStartsAgain() {
        val times = listOf(0L, 100L, 200L, 300L, 400L) + (900L..2400L step 100).toList()
        val s = starts(List(times.size) { fPair(it) }, times = times)
        assertTrue(s.isNotEmpty()); assertTrue("$s", s.first() >= 1700)
    }

    @Test fun aPairSeenJustNowInAYoungHoldIsFresh() {
        assertFalse(ThumbHold().fresh(0))
        val h = ThumbHold()
        for (t in 0L..2900L step 100) {
            h.onFrame(fPair(0), t)
            if (t == 0L) assertTrue(h.fresh(50))
            if (t == 1000L) { assertTrue(h.fresh(1000)); assertFalse(h.fresh(1400)) }
            if (t == 2900L) assertFalse(h.fresh(2900))
        }
    }

    private fun threeTurns() = Wiggle().also { w ->
        w.onFrame(Pt(0f, 0f), 0); w.onFrame(Pt(.2f, 0f), 100); w.onFrame(Pt(0f, 0f), 200)
        assertEquals(1, w.turns)
        w.onFrame(Pt(.2f, 0f), 300); w.onFrame(Pt(0f, 0f), 400)
        assertEquals(3, w.turns)
    }

    @Test fun aTurnIsAStrokeOutAndBack() {
        assertEquals(.2f, threeTurns().reach, .001f)
        val w = Wiggle()
        repeat(20) { w.onFrame(if (it % 2 == 0) Pt(0f, 0f) else Pt(.1f, 0f), it * 100L) }
        assertEquals(0, w.turns)
    }

    @Test fun turnsOlderThanTheWindowAreForgotten() {
        val w = threeTurns()
        w.onFrame(Pt(0f, 0f), 1700)
        assertEquals(0, w.turns)
    }

    @Test fun aFistPairSaysItsGapAndWhichFistIsLeft() {
        val p = fPair(0); val fp = fistPairOf(p[1], p[0])!!
        assertSame(p[0], fp.l); assertTrue("${fp.gap}", fp.gap in .9f..1.1f); assertTrue("${fp.level}", fp.level <= .05f)
    }

    @Test fun theFirstPointingFrameIsTheMiddleColumn() {
        val c = ColCursor()
        assertTrue(c.onFrame(at(0f), 0)); assertEquals(3, c.col)
        assertFalse(c.onFrame(at(0f), 100))
    }

    @Test fun oneColumnIsNineTenthsOfAHandSizeMirrored() {
        val c = started(); settle(c, at(-1.08f), 100); assertEquals(4, c.col) // picture left = his right
        val d = started(); settle(d, at(1.08f), 100); assertEquals(2, d.col)
    }

    @Test fun upAndDownDoesNotMoveIt() {
        val c = started()
        val t = settle(c, at(0f, 3f), 100); assertEquals(3, c.col)
        settle(c, at(0f, -3f), t); assertEquals(3, c.col)
    }

    @Test fun aShakyFingerDoesNotJumpColumns() {
        val c = started()
        repeat(20) { assertFalse(c.onFrame(if (it % 2 == 0) at(.5f) else at(-.5f), 100L + it * 100)) }
        assertEquals(3, c.col)
    }

    @Test fun aFingerOnTheLineStaysPut() {
        val c = started()
        var t = settle(c, at(-.6f), 100); assertEquals(3, c.col)
        t = settle(c, at(-.7f), t); assertEquals(4, c.col)
        t = settle(c, at(-.4f), t); assertEquals(4, c.col)
        settle(c, at(-.3f), t); assertEquals(3, c.col)
    }

    @Test fun pastTheEdgeItStopsAndComesStraightBack() {
        val c = started()
        val t = settle(c, at(-6f), 100); assertEquals(6, c.col)
        settle(c, at(-5f), t); assertEquals(5, c.col)
    }

    @Test fun aLostHandKeepsTheCursorThenItComesBackWhereItWas() {
        val c = started()
        settle(c, at(-1.08f), 100); assertEquals(4, c.col) // the last frame is at 1400
        assertFalse(c.onFrame(null, 1800)); assertEquals(4, c.col)
        assertTrue(c.onFrame(null, 1900)); assertEquals(-1, c.col)
        assertTrue(c.onFrame(at(1f), 2000)); assertEquals(4, c.col)
        c.reset()
        c.onFrame(at(0f), 2100); assertEquals(3, c.col)
    }
}
