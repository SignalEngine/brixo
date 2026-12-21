package app.hub.desk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private fun String.state() = Regex("\"state\":\"(\\w+)\"").find(this)!!.groupValues[1]

// A phone that ticks every 100 ms and collects what the game sent, saved and played.
private class ERig(kept: Map<String, Int> = emptyMap()) {
    val kept = kept.toMutableMap()
    val events = mutableListOf<String>(); val sounds = mutableListOf<String>()
    val g = EdgeGame({ this.kept[it] ?: 0 }, { k, v -> this.kept[k] = v }, { sounds += it }) { events += it }
    var now = 0L
    fun wait(ms: Long, allowed: Boolean = true) { var left = ms; while (left > 0) { g.onTick(now, allowed); now += 100; left -= 100 } }
    fun states() = events.map { it.state() }
}

class EdgeGameTest {
    @Test fun startSendsThePlayPicture() {
        val r = ERig(); r.g.start("menu", r.now)
        assertEquals("""{"game":"edge","state":"play","g":1,"stage":1,"from":30,"best":0,"intro":true,"by":"menu","at":0}""", r.events.single())
        assertTrue(r.g.on); assertTrue(r.g.playing)
        assertEquals(r.events.single(), r.g.currentPicture())
    }

    @Test fun thirtySecondsWithNoTapCancelsThenOff() {
        val r = ERig(); r.g.start("menu", 0)
        r.wait(29_900); assertEquals(listOf("play"), r.states())
        r.wait(200)
        assertEquals("cancelled", r.events.last().state()); assertTrue(r.events.last().contains("\"why\":\"idle\"")); assertTrue(r.events.last().endsWith("\"at\":30000}"))
        assertTrue(r.g.on); assertFalse(r.g.playing)
        r.wait(2500)
        assertEquals("off", r.events.last().state()); assertTrue(r.events.last().contains("\"why\":\"idle\"")); assertFalse(r.g.on)
        assertNull(r.g.currentPicture())
    }

    @Test fun aTapStartsTheThirtySecondsAgain() {
        val r = ERig(); r.g.start("menu", 0)
        r.wait(20_000); r.g.tap(r.now)
        r.wait(29_900); assertEquals(listOf("play"), r.states())
        r.wait(200); assertEquals("cancelled", r.events.last().state())
        assertTrue(r.events.last().endsWith("\"at\":50000}") || r.events.last().endsWith("\"at\":50100}"))
    }

    @Test fun aRightRoundChimesAWrongOneDoesNotAndBothCountAsATap() {
        val r = ERig(); r.g.start("menu", 0)
        r.wait(20_000); r.g.round(true, r.now); assertEquals(listOf("chime"), r.sounds)
        r.wait(20_000); r.g.round(false, r.now); assertEquals(listOf("chime"), r.sounds)
        r.wait(29_900); assertEquals(listOf("play"), r.states())
        r.wait(200); assertEquals("cancelled", r.events.last().state())
    }

    @Test fun theResultShowsBestAndSavesIt() {
        val r = ERig(); r.g.start("menu", 0)
        r.g.over(1, 58, 16.67, 14, 500)
        assertEquals("""{"game":"edge","state":"over","g":1,"stage":1,"ms":58,"best":58,"new":true,"nstage":2,"fms":16.67,"rounds":14,"at":500}""", r.events.last())
        assertEquals(mapOf("best" to 58, "last1" to 58, "stage" to 2), r.kept); assertFalse(r.g.playing); assertTrue(r.g.on)
        val s = ERig(mapOf("stage" to 1, "best" to 40)); s.g.start("menu", 0); s.g.over(1, 58, 16.67, 14, 500)
        assertTrue(s.events.last().contains("\"best\":40,\"new\":false"))
        val t = ERig(mapOf("stage" to 1, "best" to 100)); t.g.start("menu", 0); t.g.over(1, 58, 8.33, 14, 500)
        assertTrue(t.events.last().contains("\"best\":58,\"new\":true")); assertTrue(t.events.last().contains("\"fms\":8.33"))
    }

    @Test fun aResultForAnotherGameOrOutOfRangeIsIgnored() {
        val r = ERig(); r.g.start("menu", 0)
        r.g.over(2, 58, 16.67, 14, 500)
        r.g.over(1, 0, 16.67, 14, 500); r.g.over(1, 60_001, 16.67, 14, 500)
        r.g.over(1, 58, 0.0, 14, 500); r.g.over(1, 58, 1001.0, 14, 500); r.g.over(1, 58, Double.NaN, 14, 500)
        r.g.over(1, 58, 16.67, 0, 500); r.g.over(1, 58, 16.67, 21, 500)
        assertEquals(listOf("play"), r.states()); assertTrue(r.kept.isEmpty()); assertTrue(r.g.playing)
    }

    @Test fun thumbsUpAgainOnlyOnTheOverPicture() {
        val r = ERig(); r.g.start("menu", 0)
        assertFalse(r.g.again(100))
        r.g.over(1, 58, 16.67, 14, 500)
        assertTrue(r.g.again(600))
        assertEquals("play", r.events.last().state()); assertTrue(r.events.last().contains("\"g\":2")); assertTrue(r.events.last().contains("\"by\":\"again\""))
        assertTrue(r.g.playing)
    }

    @Test fun tenSecondsAfterTheResultItGoesOff() {
        val r = ERig(); r.g.start("menu", 0); r.g.over(1, 58, 16.67, 14, 0)
        r.wait(9900); assertEquals("over", r.events.last().state())
        r.wait(200); assertEquals("off", r.events.last().state()); assertTrue(r.events.last().contains("\"why\":\"done\"")); assertFalse(r.g.on)
    }

    @Test fun notAllowedEndsIt() {
        val r = ERig(); r.g.start("menu", 0)
        r.wait(300, allowed = false)
        assertEquals("off", r.events.last().state()); assertTrue(r.events.last().contains("\"why\":\"busy\"")); assertFalse(r.g.on)
    }

    @Test fun stopEndsItAndASecondStartIsIgnored() {
        val r = ERig(); r.g.start("menu", 0); r.g.start("voice", 10)
        assertEquals(listOf("play"), r.states())
        r.g.stop("tap", 100)
        assertEquals("off", r.events.last().state()); assertTrue(r.events.last().contains("\"why\":\"tap\"")); assertFalse(r.g.on)
        r.g.stop("tap", 200); assertEquals(2, r.events.size)
    }

    @Test fun failOnlyMovesTheClock() {
        val r = ERig(); r.g.start("menu", 0)
        r.g.fail(5000); assertEquals(listOf("play"), r.states())
        r.g.over(1, 58, 16.67, 14, 6000)
        r.g.fail(15_999); assertEquals("over", r.events.last().state())
        r.g.fail(16_000); assertEquals("off", r.events.last().state())
    }
    @Test fun theFirstGameAfterTheUpdateUsesHisV1Best() {
        val a = ERig(mapOf("best" to 58)); a.g.start("menu", 0)
        assertTrue(a.events.last(), a.events.last().contains("\"stage\":2,\"from\":30,\"best\":0"))
        val b = ERig(mapOf("best" to 400)); b.g.start("menu", 0)
        assertTrue(b.events.last(), b.events.last().contains("\"stage\":1,\"from\":30,\"best\":400"))
        val c = ERig(); c.g.start("menu", 0)
        assertTrue(c.events.last(), c.events.last().contains("\"stage\":1,\"from\":30"))
    }

    @Test fun theNextGameStartsAtTwiceHisLastScoreThere() {
        fun from(last: Int) = ERig(mapOf("stage" to 2, "last2" to last, "best2" to 50)).also { it.g.start("menu", 0) }.events.last()
        assertTrue(from(58), from(58).contains("\"stage\":2,\"from\":7,\"best\":50"))
        assertTrue(from(17).contains("\"from\":3,")); assertTrue(from(8).contains("\"from\":2,")); assertTrue(from(400).contains("\"from\":30,"))
    }

    @Test fun bestIsKeptPerStage() {
        val r = ERig(mapOf("stage" to 2, "best" to 40)); r.g.start("menu", 0); r.g.over(1, 450, 16.67, 14, 500)
        assertTrue(r.events.last(), r.events.last().contains("\"best\":450,\"new\":true"))
        assertEquals(450, r.kept["best2"]); assertEquals(40, r.kept["best"]); assertEquals(2, r.kept["stage"])
    }

    @Test fun thumbsUpAgainAtANewStageIsAnIntro() {
        val r = ERig(); r.g.start("menu", 0); r.g.over(1, 58, 16.67, 14, 500)
        assertTrue(r.g.again(600))
        assertTrue(r.events.last(), r.events.last().contains("\"stage\":2") && r.events.last().contains("\"intro\":true") && r.events.last().contains("\"by\":\"again\""))
        r.g.over(2, 450, 16.67, 14, 700); assertTrue(r.g.again(800))
        assertTrue(r.events.last(), r.events.last().contains("\"stage\":2") && !r.events.last().contains("\"intro\""))
    }

    @Test fun aStoppedGameKeepsNothing() {
        val r = ERig(); r.g.start("menu", 0); r.g.stop("tap", 100)
        assertTrue(r.kept.isEmpty())
    }
}
