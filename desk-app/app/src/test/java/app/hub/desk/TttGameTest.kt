package app.hub.desk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import kotlin.random.Random

private fun String.state() = Regex("\"state\":\"(\\w+)\"").find(this)!!.groupValues[1]
private fun String.at() = Regex("\"at\":(\\d+)").find(this)!!.groupValues[1].toLong()
private fun String.board() = Regex("\"board\":\"([XO.]{9})\"").find(this)!!.groupValues[1]
private fun String.int(key: String) = Regex("\"$key\":(-?\\d+)").find(this)?.groupValues?.get(1)?.toInt()
// Every game from this board: X plays every free square, O plays oMoves. tally: X wins, O wins, draws.
private fun play(b: CharArray, turn: Char, oMoves: (CharArray) -> List<Int>, tally: IntArray, seen: (CharArray) -> Unit = {}) {
    val line = tttLine(b)
    if (line != null) { tally[if (b[line[0]] == 'X') 0 else 1]++; return }
    if (tttFull(b)) { tally[2]++; return }
    if (turn == 'O') seen(b)
    val moves = if (turn == 'X') (0..8).filter { b[it] == '.' } else oMoves(b)
    for (i in moves) { b[i] = turn; play(b, if (turn == 'X') 'O' else 'X', oMoves, tally, seen); b[i] = '.' }
}
private val UNIT = Cursor.STEP * handSize(tAim(.5f, .5f, 0f, T_POINT))

// One frame every 100 ms (the idle hand pass). events: every picture the game sent, in order.
private class TttRig(seed: Int = 7, slip: Double = 0.0) {
    val events = mutableListOf<String>(); val clips = mutableListOf<Pair<Int, String>>()
    val g = TttGame(Random(seed), slip, { f, label -> clips += f.size to label }) { events += it }
    var now = 0L
    fun feed(hands: List<HandFrame>, allowed: Boolean = true) { g.onFrame(hands.map { it.copy(ms = now) }, now, allowed); now += 100 }
    fun take() = events.toList().also { events.clear() }
    fun idle(ms: Long) = repeat((ms / 100).toInt()) { feed(emptyList()) }
    fun cross(ms: Long = 900) = repeat((ms / 100).toInt()) { feed(tCrossed()) }
    // His pointing hand where the cursor is on this square (the cursor first appeared with the hand at .5, .5 = the centre square).
    fun on(cell: Int) = listOf(tAim(.5f - (cell % 3 - 1) * UNIT, .5f + (cell / 3 - 1) * UNIT, 0f, T_POINT))
    fun point(cell: Int, ms: Long) = repeat((ms / 100).toInt()) { feed(on(cell)) }
    // Feed frames until an event of one of these states comes. The event.
    fun until(vararg states: String, max: Int = 400, hands: () -> List<HandFrame> = { emptyList() }): String {
        repeat(max) { val n = events.size; feed(hands()); events.drop(n).firstOrNull { it.state() in states }?.let { return it } }
        error("no ${states.toList()}: $events")
    }
    fun voice(): TttRig { g.start("voice", now); return this }
    fun tap(cell: Int) = g.tap(cell, now)
    fun board() = events.last().board()
}
private fun String.has(vararg bits: String) = bits.all { it in this }
private fun String.path() = Regex("\"path\":\\[([\\d,]*)]").find(this)!!.groupValues[1].split(',').map { it.toInt() }
private fun String.line() = Regex("\"line\":\\[([\\d,]*)]").find(this)!!.groupValues[1].split(',').map { it.toInt() }

// Noughts and crosses: the board, Jarvis's play and the game (TttGame.kt). The numbers go to build/ttt-minimax.txt (gate G7).
class TttGameTest {
    private fun bare() = CharArray(9) { '.' }
    private fun free(b: CharArray) = (0..8).filter { b[it] == '.' }

    // ---- the board and Jarvis's play
    private val noSlip: IntArray by lazy { IntArray(3).also { play(bare(), 'X', { b -> tttBest(b, 'O') }, it) } }
    // Seeds 1-200, one game each: a perfect X against Jarvis with a 25% slip. The seeds X won on.
    private val beaten: List<Int> by lazy {
        (1..200).filter { seed ->
            val b = bare(); val r = Random(seed); var turn = 'X'
            while (tttLine(b) == null && !tttFull(b)) { b[if (turn == 'X') tttBest(b, 'X').first() else jarvisMove(b, r, 0.25)] = turn; turn = if (turn == 'X') 'O' else 'X' }
            tttLine(b)?.let { b[it[0]] == 'X' } ?: false
        }
    }
    // Both report lines are written together, whichever test runs first.
    private fun report() {
        File("build").mkdirs()
        File("build/ttt-minimax.txt").writeText("no slip: ${noSlip.sum()} games, ${noSlip[0]} lost, ${noSlip[1]} won, ${noSlip[2]} drawn\n" +
            "slip 0.25: lost ${beaten.size} of 200 to a perfect player (first seed ${beaten.firstOrNull()})\n")
    }

    @Test fun everyGameIsCountedRight() {
        val tally = IntArray(3)
        play(bare(), 'X', ::free, tally)
        assertEquals(listOf(131184, 77904, 46080), tally.toList()); assertEquals(255168, tally.sum())
    }

    @Test fun jarvisNeverLosesWhenHeNeverSlips() {
        report()
        assertEquals(0, noSlip[0])
    }

    @Test fun withNoSlipHisMoveIsAlwaysABestMove() =
        play(bare(), 'X', { b -> tttBest(b, 'O') }, IntArray(3), seen = { b -> for (seed in 1..3) assertTrue(jarvisMove(b, Random(seed), 0.0) in tttBest(b, 'O')) })

    @Test fun heTakesAWinEvenWhenHeSlips() { for (seed in 1..50) assertEquals(2, jarvisMove("OO.XX....".toCharArray(), Random(seed), 1.0)) }

    @Test fun withASlipHeCanBeBeaten() {
        report()
        assertTrue("lost ${beaten.size}", beaten.size in 1..199)
    }

    // ---- the game
    // A voice-started game after his first mark (the middle, by pointing) and Jarvis's answer. The think and the turn events.
    private fun opened(r: TttRig): Pair<String, String> {
        r.voice(); r.feed(r.on(4))
        val think = r.until("think") { r.on(4) }
        return think to r.until("turn") { r.on(4) }
    }
    // Point at a square until the cursor is on it. The turn event.
    private fun TttRig.reach(cell: Int): String { repeat(20) { val e = until("turn") { on(cell) }; if (e.int("cur") == cell) return e }; error("never on $cell") }
    private fun TttRig.frees() = free(board().toCharArray())
    // A whole game by taps with no slip: Jarvis wins on 2, 4, 6. The events of the game.
    private fun tapsGame(r: TttRig): List<String> {
        r.voice()
        for (c in listOf(0, 1, 3)) { r.tap(c); if (r.until("turn", "result").state() == "turn") r.idle(15_000) }
        return r.events.toList()
    }

    @Test fun aVoiceStartIsReadyWithNoPose() =
        assertEquals(listOf("""{"game":"ttt","state":"ready","board":".........","cur":-1,"fill":0,"n":0,"by":"voice","at":0}"""), TttRig().voice().events)

    @Test fun theFirstPointIsTheCentreAndAFreshRingTakesLonger() {
        val r = TttRig().voice(); r.feed(r.on(4))
        val turn = r.events.last()
        assertTrue(turn, turn.state() == "turn" && turn.has(""""cur":4,"fill":1500"""))
        val think = r.until("think") { r.on(4) }
        assertEquals(1500, think.at() - turn.at())
        assertTrue(think, think.has(""""board":"....X....",""", """"cur":-1""", """"cell":4""", """"via":"point"""", """"move":""", """"tip":[1.00,1.00]""", """"path":[4]"""))
        assertEquals(listOf("ttt"), r.clips.map { it.second })
    }

    @Test fun jarvisAnswersAfterSixTenthsOnTheSquareHeChose() {
        val r = TttRig(); val (think, turn) = opened(r)
        assertEquals(think.at() + 600, turn.at())
        assertEquals(think.int("move"), turn.int("cell"))
        assertEquals('O', turn.board()[turn.int("cell")!!])
        assertTrue(turn, turn.has(""""cur":4,"fill":0""")) // his own square, taken
    }

    @Test fun movingToASquareAndHoldingASecondPlacesThere() {
        val r = TttRig(); opened(r)
        val target = listOf(0, 2, 6, 8).first { it in r.frees() }
        val turn = r.until("turn") { r.on(target) }
        assertTrue(turn, turn.has(""""cur":$target,"fill":1000"""))
        val placed = r.until("think", "result") { r.on(target) }
        assertEquals(1000, placed.at() - turn.at())
        assertEquals(target, placed.int("cell")); assertEquals(target, placed.path().last())
    }

    @Test fun leavingTheSquareStartsTheWaitAgain() {
        val r = TttRig(); opened(r)
        val (a, b) = listOf(0, 2, 6, 8).filter { it in r.frees() }
        r.point(a, 800)
        val turn = r.reach(b)
        val placed = r.until("think", "result") { r.on(b) }
        assertEquals(b, placed.int("cell")); assertEquals(1000, placed.at() - turn.at())
    }

    @Test fun aTakenSquareIsNeverPlayed() {
        val r = TttRig(); opened(r); r.take()
        r.point(4, 3000)
        assertTrue("${r.events}", r.events.none { it.state() == "think" || it.state() == "result" })
    }

    @Test fun aTapPlacesAtOnceAndOnlyOnHisGoOnAFreeSquare() {
        val r = TttRig().voice(); r.tap(0)
        val think = r.events.last()
        assertTrue(think, think.state() == "think" && think.has(""""cell":0,"via":"tap"""") && !think.has(""""tip""""))
        val n = r.events.size
        r.tap(1); assertEquals(n, r.events.size) // Jarvis's go
        r.until("turn"); val m = r.events.size
        r.tap(0); assertEquals(m, r.events.size) // a taken square
    }

    @Test fun aWholeGameByTapsJarvisWins() {
        val r = TttRig(slip = 0.0); val all = tapsGame(r)
        val result = all.last()
        assertTrue(result, result.state() == "result" && result.has(""""board":"XXOXO.O.."""", """"n":6""", """"cell":6""", """"winner":"jarvis"""", """"line":[2,4,6]"""))
        assertTrue(all.none { it.state() == "cancelled" }) // the taps keep it alive
        r.idle(6000)
        assertTrue(r.events.last(), r.events.last().state() == "off" && r.events.last().has(""""why":"done""""))
        assertFalse(r.g.on); assertNull(r.g.currentPicture())
    }

    // He plays a best move every go, by taps. The result event.
    private fun bestPlay(r: TttRig): String {
        r.voice()
        while (true) {
            r.tap(tttBest(r.board().toCharArray(), 'X').first())
            if (r.events.last().state() == "result") return r.events.last() // his own mark ended it
            val e = r.until("turn", "result"); if (e.state() == "result") return e
        }
    }

    @Test fun perfectPlayIsADrawWithNoLine() {
        val result = bestPlay(TttRig(slip = 0.0))
        assertTrue(result, result.has(""""winner":"draw"""") && !result.has(""""line""""))
    }

    @Test fun someSeedLetsHimWinAndTheLineIsHis() {
        val wins = (1..50).map { bestPlay(TttRig(it, slip = 1.0)) }.filter { it.has(""""winner":"james"""") }
        assertTrue(wins.isNotEmpty())
        for (w in wins) assertTrue(w, w.line().all { w.board()[it] == 'X' })
    }

    @Test fun crossedArmsStartNothingFromIdleAfterAStopOrDuringAResult() {
        val r = TttRig(); r.cross(3000); assertEquals(emptyList<String>(), r.events); assertFalse(r.g.on)
        r.voice(); r.g.stop("tap", r.now); r.take(); r.cross(5000); assertEquals(emptyList<String>(), r.events)
        val d = TttRig(slip = 0.0); tapsGame(d); d.take(); d.cross(2000); assertEquals(emptyList<String>(), d.events)
    }

    @Test fun aMenuStartIsReadyWithByMenu() {
        val r = TttRig(); r.g.start("menu", 0)
        assertEquals(listOf("""{"game":"ttt","state":"ready","board":".........","cur":-1,"fill":0,"n":0,"by":"menu","at":0}"""), r.events)
    }

    @Test fun noHandForTwentySecondsOnHisGoCancels() {
        val r = TttRig().voice(); r.idle(20_100)
        val e = r.events.last()
        assertTrue(e, e.state() == "cancelled" && e.has(""""why":"hand"""")); assertEquals(20_000, e.at())
        r.idle(3900); assertEquals("cancelled", r.events.last().state()) // "Game stopped" holds 4 s
        r.idle(200)
        assertTrue(r.events.last(), r.events.last().state() == "off" && r.events.last().has(""""why":"hand""""))
    }

    @Test fun aHandButNoMarkForAMinuteCancels() {
        val r = TttRig().voice()
        repeat(601) { r.feed(listOf(tAim(.5f, .5f, 0f, T_FIST))) }
        assertTrue(r.events.last(), r.events.last().state() == "cancelled" && r.events.last().has(""""why":"idle""""))
    }

    @Test fun notAllowedNoStartAndARunningGameGoesOff() {
        val r = TttRig()
        repeat(20) { r.feed(tCrossed(), allowed = false) }
        assertEquals(emptyList<String>(), r.events)
        r.voice(); r.feed(emptyList(), allowed = false)
        assertTrue(r.events.last(), r.events.last().state() == "off" && r.events.last().has(""""why":"busy""""))
    }

    @Test fun aSecondStartIsIgnoredAndFailCancels() {
        val r = TttRig().voice().voice()
        assertEquals(listOf("ready"), r.events.map { it.state() })
        r.g.fail(r.now)
        assertTrue(r.events.last(), r.events.last().state() == "cancelled" && r.events.last().has(""""why":"camera""""))
    }

    @Test fun currentPictureIsTheLastPicture() {
        val r = TttRig().voice(); r.feed(r.on(4))
        assertEquals(r.events.last(), r.g.currentPicture())
    }

    @Test fun aHandThatComesBackIsOnTheSquareItLeft() {
        val r = TttRig().voice(); r.tap(4); r.until("turn")
        val a = r.frees().first()
        r.feed(r.on(4)) // the cursor appears on the centre, with his hand here
        r.reach(a); r.take()
        r.idle(600)
        assertTrue("${r.events}", r.events.any { it.state() == "turn" && it.has(""""cur":-1""") })
        r.take()
        r.feed(r.on(4)) // the hand anywhere
        assertTrue("${r.events}", r.events.last().has(""""cur":$a,"fill":1500"""))
    }
}
