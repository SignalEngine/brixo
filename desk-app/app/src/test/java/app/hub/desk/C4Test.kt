package app.hub.desk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import kotlin.random.Random

private fun bare() = CharArray(42) { '.' }
// A board from its 7 columns, each written from the bottom up: cols("", "", "OX", "OX", "", "", "").
private fun cols(vararg s: String): CharArray { val b = bare(); s.forEachIndexed { c, col -> col.forEachIndexed { i, ch -> b[(5 - i) * 7 + c] = ch } }; return b }
private fun free(b: CharArray) = (0..6).filter { c4Row(b, it) >= 0 }
// A random legal position with O to move and no line yet (6 to 30 discs, X first). null: someone made four on the way.
private fun position(r: Random): CharArray? {
    val b = bare(); var who = 'X'
    repeat(2 * r.nextInt(3, 16)) { val f = free(b); val cell = c4Drop(b, f[r.nextInt(f.size)], who); if (c4LineAt(b, cell) != null) return null; who = if (who == 'X') 'O' else 'X' }
    return b
}

// Connect 4 (C4.kt): the board, win detection and Jarvis's play. The numbers go to build/c4-play.txt (gate G7).
class C4Test {
    private val found: Pair<List<CharArray>, List<CharArray>> by lazy {
        val r = Random(42); val wins = mutableListOf<CharArray>(); val threats = mutableListOf<CharArray>()
        var n = 0
        while (n++ < 200_000 && (wins.size < 200 || threats.size < 200)) {
            val b = position(r) ?: continue
            val f = free(b)
            if (f.any { c4Wins(b, it, 'O') }) { if (wins.size < 200) wins += b }
            else if (f.any { c4Wins(b, it, 'X') }) { if (threats.size < 200) threats += b }
        }
        wins to threats
    }
    private val taken: Int by lazy { found.first.count { b -> listOf(0.0, 1.0).all { slip -> val p = c4Move(b.copyOf(), Random(1), slip); p.how == "win" && c4Wins(b, p.col, 'O') } } }
    private val blocked: Int by lazy { found.second.count { b -> listOf(0.0, 1.0).all { slip -> val p = c4Move(b.copyOf(), Random(1), slip); p.how == "block" && c4Wins(b, p.col, 'X') } } }
    // Jarvis won, lost, drawn
    private val vsRandom: IntArray by lazy {
        val out = IntArray(3)
        for (seed in 1..200) {
            val b = bare(); val rx = Random(1000 + seed); val ro = Random(seed); var who = 'X'
            while (true) {
                val col = if (who == 'X') free(b).let { it[rx.nextInt(it.size)] } else c4Move(b, ro, FocusGame.SLIP).col
                val cell = c4Drop(b, col, who)
                if (c4LineAt(b, cell) != null) { out[if (who == 'O') 0 else 1]++; break }
                if (c4Full(b)) { out[2]++; break }
                who = if (who == 'X') 'O' else 'X'
            }
        }
        out
    }
    private fun report() {
        File("build").mkdirs()
        File("build/c4-play.txt").writeText("wins taken: $taken of ${found.first.size}\nthreats blocked: $blocked of ${found.second.size}\nvs random: ${vsRandom[0]} won, ${vsRandom[1]} lost, ${vsRandom[2]} drawn of 200\n")
    }
    private fun with(cells: IntArray, who: Char) = bare().also { b -> cells.forEach { b[it] = who } }

    @Test fun thereAreSixtyNineLinesOfFour() {
        assertEquals(69, C4_WINDOWS.size)
        assertEquals(mapOf(1 to 24, 7 to 21, 8 to 12, 6 to 12), C4_WINDOWS.groupingBy { it[1] - it[0] }.eachCount())
    }

    @Test fun everyLineOfFourIsSeenInAllFourDirections() {
        for (w in C4_WINDOWS) for (who in "XO") {
            val b = with(w, who)
            assertEquals(w.toList(), c4Line(b))
            for (cell in w) assertEquals(w.toList(), c4LineAt(b, cell))
        }
    }

    @Test fun threeAndAGapOrAMixIsNotALine() {
        for (w in C4_WINDOWS) for (k in 0..3) {
            assertNull(c4Line(with(w, 'X').also { it[w[k]] = '.' }))
            assertNull(c4Line(with(w, 'X').also { it[w[k]] = 'O' }))
        }
    }

    @Test fun aLineDoesNotWrapRoundTheEdge() {
        assertNull(c4Line(with(intArrayOf(4, 5, 6, 7), 'X')))
        assertEquals(listOf(3, 4, 5, 6), c4Line(with(intArrayOf(3, 4, 5, 6), 'X')))
        assertEquals(listOf(35, 36, 37, 38), c4Line(with(intArrayOf(35, 36, 37, 38), 'X')))
    }

    @Test fun aDiscFallsToTheLowestFreeRow() {
        val b = bare()
        assertEquals(5, c4Row(b, 2))
        assertEquals(listOf(37, 30, 23, 16, 9, 2), List(6) { c4Drop(b, 2, 'X') })
        assertEquals(-1, c4Drop(b, 2, 'X')); assertEquals(-1, c4Row(b, 2))
    }

    @Test fun aFullBoardWithNoLineIsADraw() {
        val b = cols("XXXOOO", "OOOXXX", "XXXOOO", "OOOXXX", "XXXOOO", "OOOXXX", "XXXOOO")
        assertTrue(c4Full(b)); assertNull(c4Line(b))
    }

    private val winBoard get() = cols("", "", "", "XXX", "OOO", "", "X")
    private val blockBoard get() = cols("", "", "", "XXX", "O", "O", "")
    private val trapBoard get() = cols("OO", "OX", "XX", "OX", "", "", "")
    private val aheadBoard get() = cols("", "", "OX", "OX", "", "", "")

    @Test fun heTakesTheWinBeforeTheBlockEvenWhenHeSlips() {
        for (seed in 1..50) assertEquals(C4Pick(4, "win", C4_WIN), c4Move(winBoard, Random(seed), 1.0))
    }

    @Test fun heBlocksWhenThereIsNoWinEvenWhenHeSlips() {
        for (seed in 1..50) { val p = c4Move(blockBoard, Random(seed), 1.0); assertEquals(3, p.col); assertEquals("block", p.how) }
    }

    @Test fun aRandomMoveNeverHandsHimTheWin() {
        for (seed in 1..200) { val p = c4Move(trapBoard, Random(seed), 1.0); assertEquals("random", p.how); assertNotEquals(4, p.col) }
        val p = c4Move(trapBoard, Random(1), 0.0); assertEquals("search", p.how); assertNotEquals(4, p.col)
    }

    @Test fun theSearchSeesAWinTwoMovesAhead() {
        val p = c4Move(aheadBoard, Random(1), 0.0)
        assertEquals(4, p.col); assertEquals("search", p.how); assertTrue("${p.score}", p.score > C4_WIN)
    }

    @Test fun theBoardIsLeftAsItWas() {
        for (b in listOf(winBoard, blockBoard, trapBoard, aheadBoard)) for (slip in listOf(0.0, 1.0)) {
            val before = b.concatToString(); c4Move(b, Random(1), slip); assertEquals(before, b.concatToString())
        }
    }

    @Test fun withNoSlipTheSameBoardGivesTheSameMove() {
        val b = bare().also { it[38] = 'X' }
        assertEquals(1, (1..5).map { c4Move(b, Random(it), 0.0).col }.toSet().size)
    }

    @Test fun jarvisTakesEveryWinAndBlocksEveryThreat() {
        report()
        assertEquals(200, found.first.size); assertEquals(200, found.second.size)
        assertEquals(200, taken); assertEquals(200, blocked)
    }

    @Test fun jarvisBeatsARandomPlayer() {
        report()
        assertTrue(vsRandom.toList().toString(), vsRandom[0] >= 190)
    }
}
