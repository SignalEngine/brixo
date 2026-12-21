package app.hub.desk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class EdgeLevelTest {
    @Test fun nextMovesUpAtOrUnder300AndDownOver600() {
        for ((a, e) in listOf(Triple(1, 300, 2), Triple(1, 301, 1), Triple(1, 900, 1), Triple(2, 300, 3), Triple(2, 600, 2), Triple(2, 601, 1), Triple(3, 50, 3), Triple(3, 601, 2)).map { (s, ms, x) -> (s to ms) to x })
            assertEquals("${a.first} ${a.second}", e, EdgeLevel.next(a.first, a.second))
    }

    @Test fun fromIsTwiceTheLastScoreInTicksWithinTheLimits() {
        for ((ms, e) in listOf(0 to 30, 8 to 2, 17 to 3, 33 to 4, 58 to 7, 100 to 12, 250 to 30)) assertEquals("ms $ms", e, EdgeLevel.from(ms))
    }

    // His real games from the Hub journal (the fixture), through the rule: what level and flash his next game starts at.
    @Test fun hisGamesFromTheJournalGiveHisNextLevel() {
        val rows = javaClass.classLoader!!.getResourceAsStream("edge-journal-2026-11-24.txt")!!.bufferedReader().readLines()
        val overs = rows.mapNotNull { Regex("edge over g \\d+ ms (\\d+)").find(it)?.groupValues?.get(1)?.toInt() }
        assertTrue("no games in the fixture", overs.isNotEmpty())
        val best = overs.min()
        val kept = mutableMapOf("best" to best)
        val events = mutableListOf<String>()
        EdgeGame({ kept[it] ?: 0 }, { k, v -> kept[k] = v }, {}) { events += it }.start("menu", 0)
        val stage = Regex("\"stage\":(\\d)").find(events.single())!!.groupValues[1].toInt()
        val from = Regex("\"from\":(\\d+)").find(events.single())!!.groupValues[1].toInt()
        assertEquals(if (best <= EdgeLevel.UP_MS) 2 else 1, stage); assertEquals(if (best <= EdgeLevel.UP_MS) 30 else EdgeLevel.from(best), from)
        val rounds = rows.filter { it.contains("edge round") && !it.contains("practice true") }
        val right = rounds.count { it.contains("ok true") }
        val shortest = rounds.minOf { Regex("lvl (\\d+)").find(it)!!.groupValues[1].toInt() }
        File("build").mkdirs()
        File("build/edge-level.txt").writeText("games ${overs.size}: ms ${overs.joinToString(", ")}\nrounds ${rounds.size}, right $right, shortest flash asked $shortest ticks\nv1 best $best ms -> first v2 game: Level $stage, flash from $from ticks (${Math.round(from * 16.667)} ms)\n")
    }
}
