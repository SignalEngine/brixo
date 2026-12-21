package app.hub.desk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.random.Random

private fun String.state() = Regex("\"state\":\"(\\w+)\"").find(this)!!.groupValues[1]
private fun String.at() = Regex("\"at\":(\\d+)").find(this)!!.groupValues[1].toLong()
private fun String.board() = Regex("\"board\":\"([XO.]{42})\"").find(this)!!.groupValues[1]
private fun String.int(key: String) = Regex("\"$key\":(-?\\d+)").find(this)?.groupValues?.get(1)?.toInt()
private fun String.has(vararg bits: String) = bits.all { it in this }
private val F_UNIT = ColCursor.STEP * handSize(tAim(.5f, .5f, 0f, T_POINT))
private val BLANK = ".".repeat(42)

// One frame every 100 ms. events: every picture the break sent, in order. script: Jarvis's columns, one a go (null: he plays c4Move).
private class FocusRig(seed: Int = 7, slip: Double = 0.0, script: List<Int>? = null) {
    val events = mutableListOf<String>(); val clips = mutableListOf<Pair<Int, String>>()
    private var k = 0
    private val clipFn: (List<HandFrame>, String) -> Unit = { f, label -> clips += f.size to label }
    val g = if (script == null) FocusGame(Random(seed), slip, clipFn) { events += it }
        else FocusGame(Random(seed), slip, clipFn, { C4Pick(script[k++], "search", 0) }) { events += it }
    var now = 0L
    private var i = 0 // the wiggle's frame number
    fun feed(hands: List<HandFrame>, allowed: Boolean = true) { g.onFrame(hands.map { it.copy(ms = now) }, now, allowed); now += 100 }
    fun take() = events.toList().also { events.clear() }
    fun idle(ms: Long) = repeat((ms / 100).toInt()) { feed(emptyList()) }
    fun wiggle(ms: Long = 900) = repeat((ms / 100).toInt()) { feed(fPair(i++)) }
    // His pointing hand where the cursor is over this column (the cursor first appeared with the hand at .5 = the middle column).
    fun on(col: Int) = listOf(tAim(.5f - (col - 3) * F_UNIT, .5f, 0f, T_POINT))
    fun point(col: Int, ms: Long) = repeat((ms / 100).toInt()) { feed(on(col)) }
    // Feed frames until an event of one of these states comes. The event.
    fun until(vararg states: String, max: Int = 400, hands: () -> List<HandFrame> = { emptyList() }): String {
        repeat(max) { val n = events.size; feed(hands()); events.drop(n).firstOrNull { it.state() in states }?.let { return it } }
        error("no ${states.toList()}: $events")
    }
    fun voice(): FocusRig { g.start("voice", now); return this }
    // A voice start, then the 2 s of the ready picture: his go is showing.
    fun go(): FocusRig { voice(); idle(2100); return this }
    fun tap(col: Int) = g.tap(col, now)
    fun board() = events.last().board()
    // He taps these columns, one a go, and Jarvis answers each. The last event.
    fun taps(vararg cols: Int): String { for (c in cols) { tap(c); if (events.last().state() == "result") break; until("turn", "result") }; return events.last() }
}

// The focus break (FocusGame.kt): the start, his discs by pointing and by tap, Jarvis's answer, results, the 5-minute hard stop, the ways out.
class FocusGameTest {
    private fun heWins(r: FocusRig): String = r.voice().taps(3, 4, 5, 6)
    private fun winRig() = FocusRig(script = listOf(0, 1, 0))
    private fun FocusRig.reach(col: Int): String {
        repeat(20) { val e = until("turn") { on(col) }; if (e.int("cur") == col) return e }
        error("never over $col: $events")
    }
    private fun opened(r: FocusRig): Pair<String, String> {
        r.voice(); r.feed(r.on(3))
        val think = r.until("think") { r.on(3) }
        return think to r.until("turn") { r.on(3) }
    }
    private fun colOf(board: String, col: Int) = (0..5).map { board[it * 7 + col] }

    @Test fun aTapAfterFiveMinutesIsTheHardStopNotADisc() {
        val r = FocusRig().go(); r.take()
        r.now = 300_000; r.tap(3)
        val e = r.take(); assertEquals(1, e.size); assertOverTime(e[0]); assertEquals(BLANK, e[0].board())
    }

    @Test fun aVoiceStartIsReadyWithNoPose() =
        assertEquals(listOf("""{"game":"c4","state":"ready","board":"$BLANK","cur":-1,"fill":0,"n":0,"g":1,"left":300000,"by":"voice","at":0}"""), FocusRig().voice().events)

    @Test fun theFirstPointIsTheMiddleColumnAndAFreshRingTakesLonger() {
        val r = FocusRig().go(); r.feed(r.on(3))
        val turn = r.events.last()
        assertEquals("turn", turn.state()); assertTrue(turn, turn.has(""""cur":3,"fill":1500"""))
        val think = r.until("think") { r.on(3) }
        assertEquals(1500L, think.at() - turn.at())
        assertEquals('X', think.board()[38])
        assertTrue(think, think.has(""""cur":-1""", """"n":1""", """"col":3,"via":"point"""", """"move":""", """"how":"search"""", """"score":""", """"tip":3.00""", """"path":[3]"""))
        assertEquals(listOf("c4"), r.clips.map { it.second })
    }

    @Test fun jarvisAnswersAfterSixTenthsInTheColumnHeChose() {
        val (think, turn) = opened(FocusRig())
        assertEquals(think.at() + 600, turn.at())
        assertEquals(think.int("move"), turn.int("col"))
        assertEquals('O', colOf(turn.board(), turn.int("col")!!).first { it != '.' })
        assertTrue(turn, turn.has(""""cur":3,"fill":1500"""))
    }

    @Test fun movingToAColumnAndHoldingASecondDropsThere() {
        val r = FocusRig(); opened(r)
        val turn = r.reach(5)
        assertTrue(turn, turn.has(""""cur":5,"fill":1000"""))
        val placed = r.until("think", "result") { r.on(5) }
        assertEquals(1000L, placed.at() - turn.at()); assertEquals(5, placed.int("col"))
        assertTrue(placed, Regex("\"path\":\\[[\\d,]*5]").containsMatchIn(placed))
    }

    @Test fun leavingTheColumnStartsTheWaitAgain() {
        val r = FocusRig(); opened(r)
        r.reach(5); r.point(5, 500)
        val turn = r.reach(1)
        val placed = r.until("think", "result") { r.on(1) }
        assertEquals(1, placed.int("col")); assertEquals(1000L, placed.at() - turn.at())
    }

    @Test fun aFullColumnIsNeverPlayed() {
        val r = FocusRig(script = listOf(3, 3, 3))
        val last = r.voice().taps(3, 3, 3)
        assertEquals("turn", last.state()); assertTrue(colOf(last.board(), 3).none { it == '.' })
        r.take(); r.feed(r.on(3))
        assertEquals("turn", r.events.last().state()); assertTrue(r.events.last(), r.events.last().has(""""cur":3,"fill":0"""))
        r.point(3, 3000)
        assertTrue(r.events.none { it.state() == "think" || it.state() == "result" })
        val n = r.events.size; r.tap(3)
        assertEquals(n, r.events.size)
    }

    @Test fun aTapDropsAtOnceAndOnlyOnHisGo() {
        val r = FocusRig().voice(); r.tap(0)
        val think = r.events.last()
        assertEquals("think", think.state()); assertTrue(think, think.has(""""col":0,"via":"tap"""")); assertFalse(think, think.has(""""tip""""))
        var n = r.events.size; r.tap(1)
        assertEquals(n, r.events.size)
        r.until("turn"); n = r.events.size; r.tap(9)
        assertEquals(n, r.events.size)
    }

    @Test fun aWholeGameByTapsJarvisWins() {
        val r = FocusRig(script = listOf(0, 0, 0, 0))
        val result = r.voice().taps(6, 5, 6, 5)
        assertEquals("result", result.state())
        assertTrue(result, result.has(""""n":8""", """"col":0""", """"winner":"jarvis"""", """"line":[14,21,28,35]"""))
        assertTrue(r.events.none { it.state() == "cancelled" })
    }

    @Test fun fourAcrossWinsForHim() {
        val result = heWins(winRig())
        assertEquals("result", result.state())
        assertTrue(result, result.has(""""n":7""", """"col":6,"via":"tap"""", """"winner":"james"""", """"line":[38,39,40,41]"""))
    }

    @Test fun aFullBoardIsADrawWithNoLine() {
        val r = FocusRig(script = listOf(1, 1, 1, 3, 3, 3, 5, 5, 5, 0, 0, 0, 2, 2, 2, 4, 4, 4, 6, 6, 6))
        val result = r.voice().taps(0, 0, 0, 2, 2, 2, 4, 4, 4, 6, 6, 6, 1, 1, 1, 3, 3, 3, 5, 5, 5)
        assertEquals("result", result.state())
        assertTrue(result, result.has(""""winner":"draw"""", """"n":42""")); assertFalse(result, result.has(""""line""""))
    }

    @Test fun theResultIsLockedThreeSecondsThenPointingASecondStartsTheNextGame() {
        val r = winRig(); val result = heWins(r); r.take()
        val ready = r.until("ready") { r.on(3) }
        assertEquals(4000L, ready.at() - result.at())
        assertTrue(ready, ready.has(""""board":"$BLANK"""", """"n":0""", """"g":2""")); assertFalse(ready, ready.has(""""by""""))
        assertEquals((300_000 - ready.at()).toInt(), ready.int("left"))
        assertEquals(listOf("result", "result", "result", "ready"), r.events.map { it.state() }) // the lock counting down, then the next game
    }

    @Test fun aTapAfterTheLockStartsTheNextGameAtOnce() {
        val r = winRig(); heWins(r); r.take()
        r.tap(3)
        assertTrue(r.events.isEmpty())
        r.idle(3100); r.take(); r.tap(3)
        assertEquals(1, r.events.size); assertEquals("ready", r.events[0].state()); assertTrue(r.events[0].has(""""g":2"""))
    }

    @Test fun aResultLeftAloneEndsTheBreakWithBackToWork() {
        val r = winRig(); val result = heWins(r)
        r.idle(30_100)
        val over = r.events.last()
        assertEquals("over", over.state()); assertTrue(over, over.has(""""why":"done"""", """"left":0""")); assertEquals(result.at() + 30_000, over.at())
        r.idle(3900)
        assertEquals("over", r.events.last().state())
        r.idle(200)
        assertEquals("off", r.events.last().state()); assertTrue(r.events.last().has(""""why":"done""""))
        assertFalse(r.g.on)
    }

    private fun assertOverTime(e: String) { assertEquals("over", e.state()); assertTrue(e, e.has(""""why":"time"""", """"left":0""")) }

    @Test fun atFiveMinutesItEndsOnHisGo() {
        val r = FocusRig().voice(); r.now = 300_000; r.feed(emptyList())
        assertOverTime(r.events.last()); assertEquals(300_000L, r.events.last().at())
    }

    @Test fun oneFrameBeforeFiveMinutesTheGameGoesOn() {
        val r = FocusRig().voice(); r.tap(3); r.now = 299_900; r.feed(emptyList())
        assertEquals("turn", r.events.last().state())
        r.feed(emptyList())
        assertOverTime(r.events.last())
    }

    @Test fun atFiveMinutesItEndsWhileJarvisThinksAndHisDiscIsNotDropped() {
        val r = FocusRig().voice(); r.now = 299_800; r.tap(3)
        r.feed(emptyList()); r.feed(emptyList())
        assertEquals("think", r.events.last().state())
        r.feed(emptyList())
        assertOverTime(r.events.last()); assertTrue(r.events.last().has(""""n":1"""))
    }

    @Test fun atFiveMinutesItEndsOnAResult() {
        val r = winRig(); heWins(r); r.now = 300_000; r.feed(emptyList())
        assertOverTime(r.events.last())
    }

    @Test fun backToWorkHoldsFourSeconds() {
        val r = FocusRig().voice(); r.now = 300_000; r.feed(emptyList())
        val over = r.events.last()
        r.idle(3900)
        assertEquals(over, r.g.currentPicture())
        r.idle(200)
        assertEquals("off", r.events.last().state()); assertTrue(r.events.last().has(""""why":"time"""")); assertNull(r.g.currentPicture())
    }

    @Test fun noHandForTwentySecondsOnHisGoCancels() {
        val r = FocusRig().voice(); r.idle(20_100)
        val c = r.events.last()
        assertEquals("cancelled", c.state()); assertTrue(c, c.has(""""why":"hand"""")); assertEquals(20_000L, c.at())
        r.idle(3900)
        assertEquals("cancelled", r.events.last().state())
        r.idle(200)
        assertEquals("off", r.events.last().state()); assertTrue(r.events.last().has(""""why":"hand""""))
    }

    @Test fun aHandButNoDiscForAMinuteCancels() {
        val r = FocusRig().voice()
        repeat(601) { r.feed(listOf(tAim(.5f, .5f, 0f, T_FIST))) }
        assertEquals("cancelled", r.events.last().state()); assertTrue(r.events.last().has(""""why":"idle""""))
    }

    @Test fun notAllowedNoStartAndARunningBreakGoesOff() {
        val r = FocusRig()
        for (i in 0 until 20) r.feed(fPair(i), allowed = false)
        assertTrue(r.events.isEmpty())
        r.voice(); r.feed(emptyList(), allowed = false)
        assertEquals("off", r.events.last().state()); assertTrue(r.events.last().has(""""why":"busy""""))
    }

    @Test fun aSecondStartIsIgnoredAndFailCancels() {
        val r = FocusRig().voice().voice()
        assertEquals(listOf("ready"), r.events.map { it.state() })
        r.g.fail(r.now)
        assertEquals("cancelled", r.events.last().state()); assertTrue(r.events.last().has(""""why":"camera""""))
    }

    @Test fun wigglingThumbsStartNothingFromIdleOrAfterAStop() {
        val r = FocusRig(); r.wiggle(3000); assertTrue(r.events.isEmpty())
        r.voice(); r.g.stop("tap", r.now); assertEquals("off", r.events.last().state()); r.take(); r.wiggle(5000); assertTrue(r.events.isEmpty())
    }

    @Test fun aMenuStartIsReadyWithByMenu() {
        val r = FocusRig(); r.g.start("menu", 0)
        assertEquals(listOf("""{"game":"c4","state":"ready","board":"$BLANK","cur":-1,"fill":0,"n":0,"g":1,"left":300000,"by":"menu","at":0}"""), r.events)
    }

    @Test fun currentPictureIsTheLastPicture() {
        val r = FocusRig().go(); r.feed(r.on(3))
        assertEquals("turn", r.events.last().state()); assertEquals(r.events.last(), r.g.currentPicture())
    }

    @Test fun aHandThatComesBackIsOverTheColumnItLeft() {
        val r = FocusRig().go(); r.feed(r.on(3)); r.reach(5); r.take()
        r.idle(600)
        assertTrue("${r.events}", r.events.any { it.state() == "turn" && it.has(""""cur":-1""") })
        r.take(); r.feed(r.on(3))
        assertTrue(r.events.last(), r.events.last().has(""""cur":5,"fill":1500"""))
    }

    // C8/C3: the ready picture stays 2 s
    @Test fun theReadyPictureHoldsTwoSecondsThenHisGoShows() {
        val r = FocusRig().voice(); r.idle(2000)
        assertEquals(listOf("ready"), r.events.map { it.state() })
        r.feed(emptyList())
        assertEquals(listOf("ready", "turn"), r.events.map { it.state() })
        assertEquals(2000L, r.events.last().at()); assertTrue(r.events.last(), r.events.last().has(""""cur":-1,"fill":0"""))
    }

    @Test fun pointingInTheReadyHoldMovesTheCursorAndTheRingShowsWhatIsLeft() {
        val r = FocusRig().voice(); r.idle(1200)
        val turn = r.until("turn") { r.on(3) } // the cursor came at 1200, with no picture
        assertEquals(2000L, turn.at()); assertTrue(turn, turn.has(""""cur":3,"fill":700"""))
        assertEquals(listOf("ready", "turn"), r.events.map { it.state() })
        assertEquals(2700L, r.until("think") { r.on(3) }.at())
    }

    @Test fun aDropInTheReadyHoldEndsIt() {
        val r = FocusRig().voice()
        val think = r.until("think") { r.on(3) }
        assertEquals(1500L, think.at())
        val turn = r.until("turn") { r.on(3) }
        assertEquals(2100L, turn.at()) // Jarvis's answer: no turn picture came at 2000
        assertEquals(listOf("ready", "think", "turn"), r.events.map { it.state() })
        val t = FocusRig().voice(); t.idle(500); t.tap(0)
        assertEquals(listOf("ready", "think"), t.events.map { it.state() })
    }

    @Test fun theNextGameHasTheReadyHoldToo() {
        val r = winRig(); heWins(r); r.idle(3100); r.take(); r.tap(3)
        val ready = r.events.last()
        assertEquals(ready.at() + 2000, r.until("turn").at())
        assertEquals(listOf("ready", "turn"), r.events.map { it.state() })
    }

    // C8/C1: the lock shows itself
    @Test fun theResultLockCountsDownOnceASecond() {
        val r = winRig(); val result = heWins(r)
        assertTrue(result, result.has(""""lock":3""")); r.take()
        r.idle(3100)
        assertEquals(listOf(2 to 1000L, 1 to 2000L, 0 to 3000L), r.events.map { it.int("lock") to it.at() - result.at() })
        for (e in r.events) { assertEquals("result", e.state()); assertTrue(e, e.has(""""col":6""", """"winner":"james"""", """"line":[38,39,40,41]""")); assertFalse(e, e.has(""""via"""")) }
        r.take(); r.idle(5000)
        assertTrue(r.events.isEmpty())
    }

    // C8/C5: "Still there?" 5 s before a stop
    @Test fun fifteenSecondsWithNoHandWarnsAndAHandTakesTheWarningOff() {
        val r = FocusRig().go(); r.take()
        r.idle(12_900)
        assertTrue(r.events.isEmpty())
        r.feed(emptyList())
        assertEquals(1, r.events.size)
        val warn = r.events[0]
        assertEquals("turn", warn.state()); assertEquals(15_000L, warn.at()); assertTrue(warn, warn.has(""""warn":true"""))
        r.take(); r.feed(listOf(tAim(.5f, .5f, 0f, T_FIST)))
        assertEquals(1, r.events.size); assertEquals("turn", r.events[0].state()); assertFalse(r.events[0], r.events[0].has(""""warn""""))
        r.take(); r.idle(15_100)
        assertTrue(r.events.last(), r.events.last().has(""""warn":true"""))
        r.idle(5000)
        assertEquals("cancelled", r.events.last().state()); assertTrue(r.events.last().has(""""why":"hand""""))
    }

    @Test fun fiftyFiveSecondsWithNoDiscWarnsThenItStops() {
        val r = FocusRig().voice()
        val fist = listOf(tAim(.5f, .5f, 0f, T_FIST))
        repeat(550) { r.feed(fist) }
        assertTrue(r.events.none { it.has(""""warn"""") })
        r.feed(fist)
        assertEquals(55_000L, r.events.last().at()); assertTrue(r.events.last(), r.events.last().has(""""state":"turn"""", """"warn":true"""))
        repeat(50) { r.feed(fist) }
        assertEquals("cancelled", r.events.last().state()); assertEquals(60_000L, r.events.last().at())
        assertEquals(1, r.events.count { it.has(""""warn"""") })
    }

    @Test fun afterJarvisAnswersTheWarningIsGone() {
        val r = FocusRig().voice()
        val fist = listOf(tAim(.5f, .5f, 0f, T_FIST))
        repeat(560) { r.feed(fist) }
        r.tap(3)
        val turn = r.until("turn") { fist }
        assertFalse(turn, turn.has(""""warn""""))
    }
}
