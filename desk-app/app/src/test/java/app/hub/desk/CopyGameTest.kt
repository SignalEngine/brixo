package app.hub.desk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.random.Random

private fun String.state() = Regex("\"state\":\"(\\w+)\"").find(this)!!.groupValues[1]
private fun String.seq() = Regex("\"seq\":\\[([^\\]]*)]").find(this)?.groupValues?.get(1)?.split(',')?.map { Shape.valueOf(it.trim('"').uppercase()) }
private fun String.num(k: String) = Regex("\"$k\":(\\d+)").find(this)?.groupValues?.get(1)?.toInt()
private fun fingers(s: Shape) = when (s) { Shape.ROCK -> T_FIST; Shape.PAPER -> T_FLAT; Shape.SCISSORS -> listOf(true, true, false, false) }

// One frame every 100 ms. events: every picture the game sent, in order.
private class CRig(seed: Int = 3, var best: Int = 0) {
    val events = mutableListOf<String>(); val over = mutableListOf<Int>(); val sounds = mutableListOf<String>()
    val g = CopyGame(Random(seed), { best }, { over += it }, { sounds += it }) { events += it }
    var now = 0L
    fun feed(s: Shape?, allowed: Boolean = true) { g.onFrame(s?.let { tHand(fingers(it), ms = now) }, now, allowed); now += 100 }
    fun wait(ms: Long, s: Shape? = null) = repeat((ms / 100).toInt()) { feed(s) }
    fun until(state: String, max: Int = 400): String { repeat(max) { if (events.lastOrNull()?.state() == state) return events.last(); feed(if (now % 1000 == 0L) Shape.SCISSORS else null) }; error("never reached $state: ${events.takeLast(3)}") }
    fun row(): List<Shape> = events.last { it.seq() != null && it.state() == "show" }.seq()!!
    fun lazyWait(ms: Long) = repeat((ms / 100).toInt()) { feed(if (it % 10 == 0) Shape.SCISSORS else null) } // one frame of a hand a second: seen, never a read
    fun states() = events.map { it.state() }
    // shows the row, then copies each shape: held 1 s, hand away 0.5 s
    fun copy(shapes: List<Shape>) { until("turn"); for (s in shapes) { wait(1000, s); wait(500) } }
}

class CopyGameTest {
    @Test fun spanGrowsByOneShapePerWonRound() {
        val r = CRig(); r.g.start("menu", r.now)
        r.until("show"); val a = r.row(); assertEquals(2, a.size)
        r.copy(a); r.until("won"); assertEquals("2 shapes copied, next is 3", 3, r.events.last().num("len")!!.let { it })
        r.until("show"); assertEquals(3, r.row().size)
        r.copy(r.row()); r.until("won")
        r.until("show"); assertEquals(4, r.row().size)
    }

    @Test fun twoMissesAtOneLengthEndTheGameAndTheSpanIsTheLongestRowCopied() {
        val r = CRig(best = 1); r.g.start("menu", r.now)
        r.until("show"); val a = r.row(); r.copy(a); r.until("won")           // length 2 won
        r.until("show"); val b = r.row(); assertEquals(3, b.size)
        r.until("turn"); r.wait(1000, Shape.entries.first { it != b[0] })       // wrong first shape: miss 1
        val m1 = r.until("miss"); assertTrue(m1.contains("\"left\":1")); assertTrue(m1.contains("\"exp\":\"${b[0].name.lowercase()}\""))
        r.until("show"); val c = r.row(); assertEquals("a new row of the same length", 3, c.size)
        r.until("turn"); r.wait(1000, Shape.entries.first { it != c[0] })      // miss 2
        val over = r.until("over")
        assertEquals(2, over.num("span")); assertEquals(2, over.num("best")); assertTrue(over.contains("\"new\":true"))
        assertEquals(listOf(2), r.over)
        r.wait(10_100); assertFalse(r.g.on)
    }

    @Test fun aHeldFistCountsOnceAndTheSameShapeTwiceNeedsTheHandToDrop() {
        var seed = 0; var rows: List<Shape>
        do { val r = CRig(seed++); r.g.start("menu", 0); r.until("show"); rows = r.row() } while (rows[0] != rows[1])
        val r = CRig(seed - 1); r.g.start("menu", 0); r.until("turn")
        r.wait(3000, rows[0])                                // held 3 s: one shape counted, never two
        assertTrue(r.events.last().contains("\"n\":1"))
        assertTrue(r.events.last().contains("\"down\":true"))
        r.wait(500); assertFalse("hand down: the cue goes (review P2)", r.events.last().contains("\"down\":true"))
        r.wait(1000, rows[1]); r.until("won")  // hand drops, shows it again: round won
    }

    @Test fun aHandAlreadyUpWhenTheTurnBeginsCountsOnlyAfterItChangedOrLeft() {
        val r = CRig(); r.g.start("menu", 0); r.until("show"); val a = r.row()
        // the hand stays up on the first shape of the row all through the show phase and the start of the turn
        while (r.events.last().state() != "turn") r.feed(a[0])
        r.wait(2000, a[0]); assertTrue(r.events.last().contains("\"n\":0"))
        r.wait(500); r.wait(1000, a[0]); assertTrue(r.events.last().contains("\"n\":1"))
    }

    @Test fun noMajorityAsksToHoldSteadyWithNoPenalty() {
        val r = CRig(); r.g.start("menu", 0); r.until("turn"); val a = r.row()
        repeat(2) { r.feed(Shape.ROCK); r.feed(Shape.PAPER); r.feed(Shape.SCISSORS) }   // never 3 votes for one shape
        r.wait(300)
        assertTrue(r.events.any { it.contains("\"steady\":true") })
        assertTrue("a soft chime for hold it steady", r.sounds.count { it == "chime" } >= 2)
        assertFalse(r.states().contains("miss"))
        r.wait(500); r.copy(a); r.until("won")
    }

    @Test fun eightSecondsWithNothingCountedIsAMissAndTheDotsDimFirst() {
        val r = CRig(); r.g.start("menu", 0); r.until("turn")
        r.wait(5200, null); assertEquals(listOf("tick"), r.sounds.filter { it == "tick" }); assertTrue(r.events.any { it.contains("\"tick\":true") && it.contains("\"dim\":true") })
        r.wait(3000); assertTrue(r.states().contains("miss"))
        assertTrue(r.events.last { it.state() == "miss" }.contains("\"left\":1"))
    }

    @Test fun aMissShowsWhatHeShowedThenTheRowOnceThenANewRow() {
        val r = CRig(); r.g.start("menu", 0); r.until("turn"); r.lazyWait(8100)
        r.until("show"); r.until("turn")
        val phases = r.events.filter { it.state() == "miss" }.map { Regex("\"ph\":\"(\\w+)\"").find(it)!!.groupValues[1] }.distinct()
        assertEquals(listOf("read", "seq", "new"), phases)
    }

    @Test fun thumbsUpAgainOnTheOverPictureStartsANewGameAndNothingElseDoes() {
        val r = CRig(); r.g.start("menu", 0); assertFalse(r.g.again(r.now))
        r.until("turn"); r.lazyWait(8100); r.until("show"); r.until("turn"); r.lazyWait(8100)
        r.until("over"); assertTrue(r.events.last().contains("\"span\":0"))
        assertTrue(r.g.again(r.now)); assertEquals("ready", r.events.last().state()); assertTrue(r.events.last().contains("\"by\":\"again\""))
    }

    @Test fun stopWakeAndMuteEndIt() {
        val r = CRig(); r.g.start("menu", 0); r.wait(500); r.feed(null, allowed = false)
        assertEquals("off", r.events.last().state()); assertFalse(r.g.on)
    }

    @Test fun noHandForTwentySecondsCancels() {
        val r = CRig(); r.g.start("menu", 0); r.wait(21_000); assertTrue(r.events.last().contains("\"why\":\"hand\""))
    }
}
