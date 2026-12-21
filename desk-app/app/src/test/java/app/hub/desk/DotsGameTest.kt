package app.hub.desk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private fun String.dstate() = Regex("\"state\":\"(\\w+)\"").find(this)!!.groupValues[1]

// A phone that ticks every 100 ms and collects what the game sent, saved and played.
private class DRig(var best: Int = 0) {
    val events = mutableListOf<String>(); val saved = mutableListOf<Int>(); val sounds = mutableListOf<String>()
    val g = DotsGame({ best }, { saved += it }, { sounds += it }) { events += it }
    var now = 0L
    fun wait(ms: Long, allowed: Boolean = true) { var left = ms; while (left > 0) { g.onTick(now, allowed); now += 100; left -= 100 } }
    fun states() = events.map { it.dstate() }
}

class DotsGameTest {
    @Test fun startSendsThePlayPicture() {
        val r = DRig(); r.g.start("menu", r.now)
        assertEquals("""{"game":"dots","state":"play","g":1,"best":0,"by":"menu","at":0}""", r.events.single())
        assertTrue(r.g.on); assertTrue(r.g.playing)
        assertEquals(r.events.single(), r.g.currentPicture())
    }

    @Test fun thirtySecondsWithNoTouchCancelsThenOff() {
        val r = DRig(); r.g.start("menu", 0)
        r.wait(29_900); assertEquals(listOf("play"), r.states())
        r.wait(200)
        assertEquals("cancelled", r.events.last().dstate()); assertTrue(r.events.last().contains("\"why\":\"idle\"")); assertTrue(r.events.last().endsWith("\"at\":30000}"))
        assertTrue(r.g.on); assertFalse(r.g.playing)
        r.wait(2500)
        assertEquals("off", r.events.last().dstate()); assertTrue(r.events.last().contains("\"why\":\"idle\"")); assertFalse(r.g.on)
        assertNull(r.g.currentPicture())
    }

    @Test fun aTapStartsTheThirtySecondsAgain() {
        val r = DRig(); r.g.start("menu", 0)
        r.wait(20_000); r.g.tap(r.now)
        r.wait(29_900); assertEquals(listOf("play"), r.states())
        r.wait(200); assertEquals("cancelled", r.events.last().dstate())
        assertTrue(r.events.last().endsWith("\"at\":50000}") || r.events.last().endsWith("\"at\":50100}"))
    }

    @Test fun aWrongCircleBeepsAJoinDoesNotAndBothCountAsATouch() {
        val r = DRig(); r.g.start("menu", 0)
        r.wait(20_000); r.g.round(true, r.now); assertEquals(emptyList<String>(), r.sounds)
        r.wait(20_000); r.g.round(false, r.now); assertEquals(listOf("beep"), r.sounds)
        r.wait(29_900); assertEquals(listOf("play"), r.states())
        r.wait(200); assertEquals("cancelled", r.events.last().dstate())
    }

    @Test fun theResultShowsBestSavesItAndChimes() {
        val r = DRig(best = 0); r.g.start("menu", 0)
        r.g.over(1, 47_312, 1, 25, 500)
        assertEquals("""{"game":"dots","state":"over","g":1,"ms":47312,"errors":1,"n":25,"best":47312,"new":true,"at":500}""", r.events.last())
        assertEquals(listOf(47_312), r.saved); assertEquals(listOf("chime"), r.sounds); assertFalse(r.g.playing); assertTrue(r.g.on)
        val s = DRig(best = 40_000); s.g.start("menu", 0); s.g.over(1, 47_312, 1, 25, 500)
        assertEquals("""{"game":"dots","state":"over","g":1,"ms":47312,"errors":1,"n":25,"best":40000,"new":false,"at":500}""", s.events.last())
        assertEquals(listOf(47_312), s.saved) // the caller keeps the lower
        val t = DRig(best = 60_000); t.g.start("menu", 0); t.g.over(1, 47_312, 1, 25, 500)
        assertEquals("""{"game":"dots","state":"over","g":1,"ms":47312,"errors":1,"n":25,"best":47312,"new":true,"at":500}""", t.events.last())
    }

    @Test fun aTrailStoppedAtFiveMinutesIsShownButNeverABest() {
        val r = DRig(best = 47_312); r.g.start("menu", 0)
        r.g.over(1, 300_000, 3, 17, 500)
        assertEquals("""{"game":"dots","state":"over","g":1,"ms":300000,"errors":3,"n":17,"best":47312,"new":false,"at":500}""", r.events.last())
        assertTrue(r.saved.isEmpty()); assertTrue(r.sounds.isEmpty())
    }

    @Test fun aResultForAnotherGameOrOutOfRangeIsIgnored() {
        val r = DRig(); r.g.start("menu", 0)
        r.g.over(2, 47_312, 1, 25, 100)
        r.g.over(1, 0, 1, 25, 100); r.g.over(1, 300_001, 1, 25, 100)
        r.g.over(1, 47_312, -1, 25, 100); r.g.over(1, 47_312, 1000, 25, 100)
        r.g.over(1, 47_312, 1, 0, 100); r.g.over(1, 47_312, 1, 26, 100)
        r.g.over(1, 47_312, 1, 17, 100)
        assertEquals(listOf("play"), r.states()); assertTrue(r.saved.isEmpty()); assertTrue(r.g.playing)
    }

    @Test fun thumbsUpAgainOnlyOnTheOverPicture() {
        val r = DRig(); r.g.start("menu", 0)
        assertFalse(r.g.again(100)); assertEquals(listOf("play"), r.states())
        r.g.over(1, 47_312, 1, 25, 500)
        assertTrue(r.g.again(600))
        assertEquals("""{"game":"dots","state":"play","g":2,"best":0,"by":"again","at":600}""", r.events.last())
    }

    @Test fun touchAgainOnlyOnOver() {
        val r = DRig(); r.g.start("menu", 0)
        assertFalse(r.g.touch(1, 100)); assertEquals(listOf("play"), r.states())            // PLAY: no new game
        r.g.over(1, 47_312, 1, 25, 500)
        assertFalse(r.g.touch(0, 550)); assertEquals(listOf("play", "over"), r.states())     // OVER, but any other cell: nothing
        assertTrue(r.g.touch(1, 600))
        assertEquals("""{"game":"dots","state":"play","g":2,"best":0,"by":"again","at":600}""", r.events.last())
        assertFalse(r.g.touch(1, 700)); assertEquals(3, r.events.size)                       // PLAY again: gameTap(1) keeps its old meaning
    }

    @Test fun tenSecondsAfterTheResultItGoesOff() {
        val r = DRig(); r.g.start("menu", 0); r.g.over(1, 47_312, 1, 25, 0)
        r.wait(9_900); assertEquals("over", r.events.last().dstate())
        r.wait(200)
        assertEquals("off", r.events.last().dstate()); assertTrue(r.events.last().contains("\"why\":\"done\"")); assertFalse(r.g.on)
    }

    @Test fun notAllowedEndsIt() {
        val r = DRig(); r.g.start("menu", 0)
        r.wait(1000, allowed = false)
        assertEquals("off", r.events.last().dstate()); assertTrue(r.events.last().contains("\"why\":\"busy\"")); assertFalse(r.g.on)
    }

    @Test fun stopEndsItAndASecondStartIsIgnored() {
        val r = DRig(); r.g.start("menu", 0); r.g.start("voice", 10)
        assertEquals(listOf("play"), r.states())
        r.g.stop("tap", 20)
        assertEquals("off", r.events.last().dstate()); assertTrue(r.events.last().contains("\"why\":\"tap\"")); assertFalse(r.g.on)
    }

    @Test fun failOnlyMovesTheClock() {
        val r = DRig(); r.g.start("menu", 0)
        r.g.fail(100)
        assertEquals(listOf("play"), r.states()); assertTrue(r.g.on)
        r.g.fail(30_000)
        assertEquals("cancelled", r.events.last().dstate())
    }
}
