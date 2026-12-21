package app.hub.desk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private fun String.cdstate() = Regex("\"state\":\"(\\w+)\"").find(this)!!.groupValues[1]

// A phone that ticks every 100 ms and collects what the game sent and played; the prefs are a map.
private class CdRig(kept: Map<String, Int> = emptyMap(), var day: Int = 20781, var seed: Int = 4242) {
    val kept = kept.toMutableMap()
    val events = mutableListOf<String>(); val sounds = mutableListOf<String>()
    val g = CountdownGame({ this.kept[it] ?: 0 }, { k, v -> this.kept[k] = v }, { day }, { seed }, { sounds += it }) { events += it }
    var now = 0L
    fun wait(ms: Long, allowed: Boolean = true) { var left = ms; while (left > 0) { g.onTick(now, allowed); now += 100; left -= 100 } }
    fun states() = events.map { it.cdstate() }
}

class CountdownGameTest {
    @Test fun startSendsTodaysBoard() {
        val r = CdRig(); r.g.start("menu", r.now)
        assertEquals("""{"game":"countdown","state":"play","g":1,"daily":true,"day":20781,"seed":0,"done":-1,"streak":0,"run":0,"best":0,"by":"menu","at":0}""", r.events.single())
        assertTrue(r.g.on); assertTrue(r.g.playing)
        assertEquals(r.events.single(), r.g.currentPicture())
    }

    @Test fun aSecondPlayTheSameDayIsEndless() {
        val r = CdRig(mapOf("dailyDay" to 20781, "dailyScore" to 7)); r.g.start("menu", 0)
        assertTrue(r.events.single().contains(""""daily":false,"day":20781,"seed":4242,"done":7"""))
        val q = CdRig(mapOf("dailyDay" to 20780, "dailyScore" to 7)); q.g.start("menu", 0)
        assertTrue(q.events.single().contains(""""daily":true"""))
    }

    @Test fun aSeedOfZeroBecomesOne() {
        val r = CdRig(mapOf("dailyDay" to 20781), seed = 0); r.g.start("menu", 0)
        assertTrue(r.events.single().contains(""""seed":1"""))
    }

    @Test fun anExactDailyScoresTenStartsAStreakAndChimes() {
        val r = CdRig(); r.g.start("menu", 0); r.g.over(1, 0, 3, 21_500, 500)
        assertEquals("""{"game":"countdown","state":"over","g":1,"daily":true,"day":20781,"seed":0,"score":10,"off":0,"steps":3,"ms":21500,"streak":1,"run":10,"best":10,"new":true,"at":500}""", r.events.last())
        assertEquals(mapOf("streak" to 1, "streakDay" to 20781, "dailyDay" to 20781, "dailyScore" to 10, "best" to 10), r.kept)
        assertEquals(listOf("chime"), r.sounds)
    }

    @Test fun theStreakGrowsDayOnDayAndAMissedDayBreaksIt() {
        val a = CdRig(mapOf("streak" to 3, "streakDay" to 20780)); a.g.start("menu", 0)
        assertTrue(a.events.single().contains(""""streak":3""")); a.g.over(1, 0, 2, 9000, 100)
        assertTrue(a.events.last().contains(""""streak":4"""))
        val b = CdRig(mapOf("streak" to 3, "streakDay" to 20779)); b.g.start("menu", 0)
        assertTrue(b.events.single().contains(""""streak":0""")); b.g.over(1, 0, 2, 9000, 100)
        assertTrue(b.events.last().contains(""""streak":1"""))
    }

    @Test fun aNearMissDailyEndsTheStreak() {
        val r = CdRig(mapOf("streak" to 3, "streakDay" to 20780)); r.g.start("menu", 0); r.g.over(1, 3, 2, 45_000, 500)
        assertTrue(r.events.last().contains(""""score":7,"off":3"""))
        assertTrue(r.events.last().contains(""""streak":0"""))
        assertEquals(0, r.kept["streak"]); assertEquals(20780, r.kept["streakDay"]); assertEquals(7, r.kept["dailyScore"])
        assertTrue(r.sounds.isEmpty())
    }

    @Test fun aHitInOvertimeScoresTheRunButNotTheDayOrTheStreak() {
        val r = CdRig(mapOf("streak" to 3, "streakDay" to 20780)); r.g.start("menu", 0); r.g.over(1, 0, 3, 72_000, 500, late = true)
        assertEquals("""{"game":"countdown","state":"over","g":1,"daily":true,"day":20781,"seed":0,"score":10,"off":0,"steps":3,"ms":72000,"streak":0,"run":10,"best":10,"new":true,"late":true,"at":500}""", r.events.last())
        assertEquals(0, r.kept["streak"]); assertEquals(20780, r.kept["streakDay"]); assertEquals(0, r.kept["dailyScore"]); assertEquals(20781, r.kept["dailyDay"])
        assertEquals(listOf("chime"), r.sounds)
    }

    @Test fun aBoardMayTakeThirtyMinutes() {
        val r = CdRig(); r.g.start("menu", 0); r.g.over(1, 0, 3, 1_800_000, 500, late = true)
        assertEquals(listOf("play", "over"), r.states())
    }

    @Test fun thePointsTable() {
        assertEquals(listOf(10, 7, 7, 5, 5, 0), listOf(0, 1, 5, 6, 10, 11).map { CountdownGame.points(it) })
        val r = CdRig(); r.g.start("menu", 0); r.g.over(1, 0, 0, 45_000, 500)
        assertTrue(r.events.last().contains(""""score":0,"off":0,"steps":0"""))
    }

    @Test fun aResultForAnotherGameOrOutOfRangeIsIgnored() {
        val r = CdRig(); r.g.start("menu", 0)
        r.g.over(2, 0, 3, 1000, 10); r.g.over(1, -1, 3, 1000, 10); r.g.over(1, 100_000, 3, 1000, 10); r.g.over(1, 0, 6, 1000, 10)
        r.g.over(1, 0, 3, -1, 10); r.g.over(1, 0, 3, 1_800_001, 10); r.g.over(1, 3, 0, 1000, 10)
        assertEquals(listOf("play"), r.states()); assertTrue(r.kept.isEmpty())
    }

    @Test fun theNextBoardIsEndlessAndTheTotalGrows() {
        val r = CdRig(); r.g.start("menu", 0); r.g.over(1, 0, 3, 21_500, 500)
        assertTrue(r.g.again(600))
        assertEquals("""{"game":"countdown","state":"play","g":2,"daily":false,"day":20781,"seed":4242,"done":10,"streak":1,"run":10,"best":10,"by":"again","at":600}""", r.events.last())
        r.g.over(2, 8, 2, 30_000, 700)
        assertTrue(r.events.last().contains(""""score":5"""))
        assertTrue(r.events.last().contains(""""run":15,"best":15,"new":true"""))
    }

    @Test fun aNewStartIsANewSitting() {
        val r = CdRig(); r.g.start("menu", 0); r.g.over(1, 0, 3, 21_500, 500); r.g.again(600); r.g.over(2, 8, 2, 30_000, 700)
        r.g.stop("tap", 800); assertFalse(r.g.on)
        r.g.start("menu", 900)
        assertTrue(r.events.last().contains(""""run":0,"best":15"""))
    }

    @Test fun bestIsKeptOnlyWhenBeaten() {
        val r = CdRig(mapOf("best" to 41)); r.g.start("menu", 0); r.g.over(1, 0, 3, 21_500, 500)
        assertTrue(r.events.last().contains(""""run":10,"best":41,"new":false"""))
        assertEquals(41, r.kept["best"])
    }

    @Test fun thumbsUpAgainOnlyOnTheOverPicture() {
        val r = CdRig(); assertFalse(r.g.again(0)); r.g.start("menu", 0); assertFalse(r.g.again(10))
        r.g.over(1, 0, 3, 1000, 20); assertTrue(r.g.again(30)); assertEquals(listOf("play", "over", "play"), r.states())
    }

    @Test fun touchOneOnTheResultIsAgainElsewhereATap() {
        val r = CdRig(); r.g.start("menu", 0)
        assertFalse(r.g.touch(1, 50_000)); r.wait(0); r.now = 50_000; r.wait(9_000); assertEquals(listOf("play"), r.states()) // a tap at 50 s: no cancel at 60 s
        r.g.over(1, 0, 3, 1000, r.now); assertTrue(r.g.touch(1, r.now + 10)); assertEquals(listOf("play", "over", "play"), r.states())
    }

    @Test fun aTouchKeepsTheResultUp() {
        val r = CdRig(); r.g.start("menu", 0); r.g.over(1, 0, 3, 1000, 0)
        r.wait(50_000); r.g.tap(r.now); r.wait(50_000)
        assertEquals(listOf("play", "over"), r.states()); assertTrue(r.g.on)
        r.wait(10_100); assertEquals(listOf("play", "over", "off"), r.states()); assertTrue(r.events.last().contains(""""why":"done""""))
    }

    @Test fun sixtySecondsAfterTheResultItGoesOff() {
        val r = CdRig(); r.g.start("menu", 0); r.g.over(1, 0, 3, 1000, 0)
        r.wait(59_900); assertEquals(listOf("play", "over"), r.states()); assertTrue(r.g.on)
        r.wait(200); assertEquals("off", r.states().last()); assertTrue(r.events.last().contains(""""why":"done""""))
    }

    @Test fun sixtySecondsWithNoTouchCancelsThenOff() {
        val r = CdRig(); r.g.start("menu", 0)
        r.wait(59_900); assertEquals(listOf("play"), r.states())
        r.wait(200); assertEquals(listOf("play", "cancelled"), r.states()); assertTrue(r.events.last().contains(""""why":"idle""""))
        r.wait(2_700); assertEquals(listOf("play", "cancelled", "off"), r.states()); assertTrue(r.events.last().contains(""""why":"idle""""))
        assertFalse(r.g.on); assertNull(r.g.currentPicture())
    }

    @Test fun aTapStartsTheSixtySecondsAgain() {
        val r = CdRig(); r.g.start("menu", 0)
        r.wait(40_000); r.g.tap(r.now); r.wait(59_000); assertEquals(listOf("play"), r.states())
        r.wait(1_500); assertEquals("cancelled", r.states().last())
    }

    @Test fun aRefusedStepBeepsAStepDoesNotAndBothCountAsATouch() {
        val r = CdRig(); r.g.start("menu", 0)
        r.wait(40_000); r.g.round(false, r.now); assertEquals(listOf("beep"), r.sounds)
        r.wait(30_000); r.g.round(true, r.now); assertEquals(listOf("beep"), r.sounds)
        r.wait(59_000); assertEquals(listOf("play"), r.states())
    }

    @Test fun notAllowedEndsIt() {
        val r = CdRig(); r.g.start("menu", 0); r.wait(500, allowed = false)
        assertEquals(listOf("play", "off"), r.states()); assertTrue(r.events.last().contains(""""why":"busy""""))
    }

    @Test fun stopEndsItAndASecondStartIsIgnored() {
        val r = CdRig(); r.g.start("menu", 0); r.g.start("voice", 10); assertEquals(listOf("play"), r.states())
        r.g.stop("tap", 20); assertEquals(listOf("play", "off"), r.states()); assertTrue(r.events.last().contains(""""why":"tap""""))
        assertFalse(r.g.on); r.g.stop("tap", 30); assertEquals(2, r.events.size)
    }

    @Test fun failOnlyMovesTheClock() {
        val r = CdRig(); r.g.start("menu", 0)
        r.now = 59_000; r.g.fail(r.now); assertEquals(listOf("play"), r.states())
        r.now = 61_000; r.g.fail(r.now); assertEquals(listOf("play", "cancelled"), r.states())
    }
}
